import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { type CoreInstance, launch } from "@fdash-app/bench/core-target";
import { freePort } from "@fdash-app/bench/free-port";
import { API_PREFIX } from "@fdash-app/contracts";
import { afterAll, beforeAll, expect } from "vitest";
import { answered, pluginCalls } from "../api-coverage/record.ts";
import { isRunning } from "./processes.ts";
import { recordPlugins } from "./record-plugins.ts";
import { currentTarget, REPOSITORY, serverCommand, stageApp } from "./target.ts";
import { makeWorkerDisk, type WorkerDisk } from "./worker-disk.ts";

/** The version every core of the suite is told to be. */
export const TEST_VERSION = "0.0.0-conformance";

/** A running core with a writable root `media`, and the others a case asks for, in a folder of its own. */
export interface TestedCore {
  readonly origin: string;
  /** The folder of the root `media`. */
  readonly media: string;
  /** The folder of its configuration and state. */
  readonly config: string;
  /** The folder of a root, as the system names it without links. */
  root(id: string): string;
  /** Its log so far, a JSON object per line. */
  log(): string;
  /** The disk its workers see; only with `workerDisk`. */
  readonly disk: WorkerDisk;
  /** A request to a path of the API (`/health`), as any client would send it. */
  request(path: string, init?: RequestInit): Promise<Response>;
  /**
   * Ends the core as a service manager does and answers its exit code; `null` when it was killed. A
   * second call answers the same.
   */
  stop(): Promise<number | null>;
  /** Ends the main process of the core at once, as the system does when memory runs out. */
  kill(): Promise<void>;
  /** Waits until the core ends on its own and answers its exit code. */
  ended(): Promise<number | null>;
  /** Starts the core that has ended once more, on the same state, as its supervisor does. */
  startAgain(): Promise<void>;
}

/** What the cases of a file need besides the usual core. */
export interface CoreSetup {
  /** More deployment variables. */
  readonly env?: Readonly<Record<string, string>>;
  /** The files of a web app to serve, by their path in its folder. */
  readonly web?: Readonly<Record<string, string>>;
  /** Whether the core has the plugins of the suite (`plugins/`) built in, instead of its own. */
  readonly plugins?: boolean;
  /** The hosts that the plugin `tasks` of the suite may reach. */
  readonly network?: readonly string[];
  /** Settings of `fdash.toml`. */
  readonly settings?: ConfigSettings;
  /** Runs it from an application folder as it ships, not from the repository, which plugins may then not read. */
  readonly shipped?: boolean;
  /** Runs before the first start, on a copy of the plugins of the suite. */
  readonly prepare?: (folders: CoreFolders) => Promise<void>;
  /** The roots instead of `media` alone, which must be among them. */
  readonly roots?: readonly TestRoot[];
  /** Whether a case makes the disk of the workers bad or holds them (`--faults`). */
  readonly workerDisk?: boolean;
}

/** Sections of the configuration with their keys. */
type ConfigSettings = Readonly<Record<string, Readonly<Record<string, string | number | boolean>>>>;

/** Where a core will find its things. */
export interface CoreFolders {
  readonly app: string;
  readonly media: string;
  /** The built-in plugins, a folder each. */
  readonly plugins: string;
  readonly config: string;
}

export interface TestRoot {
  readonly id: string;
  /** The folder: `id` in the folder of the core, another one there, or a whole path. */
  readonly folder?: string;
  /** Declares that the root takes only names Windows does. */
  readonly windowsNames?: boolean;
  readonly readOnly?: boolean;
}

const PLUGINS = join(REPOSITORY, "tooling/conformance/plugins");

/**
 * One core for the cases of a file: starts it before them and ends it after them. Call it in `describe`
 * and the answer in a case.
 */
export function useTestedCore(setup: CoreSetup = {}): () => TestedCore {
  let core: TestedCore | undefined;
  beforeAll(async () => {
    core = await startTestedCore(setup);
  });
  afterAll(async () => {
    await core?.stop();
  });
  return () => {
    if (core === undefined) throw new Error("The core runs only while the cases do");
    return core;
  };
}

/** Starts the core of this run with a fresh configuration and waits until it is healthy. */
export async function startTestedCore(setup: CoreSetup): Promise<TestedCore> {
  const parent = join(REPOSITORY, ".test-tmp");
  await mkdir(parent, { recursive: true });
  const folder = await realpath(await mkdtemp(join(parent, "conformance-")));
  const roots = (setup.roots ?? [{ id: "media" }]).map((root: TestRoot) => ({
    ...root,
    dir: resolve(folder, root.folder ?? root.id),
  }));
  for (const { dir } of roots) await mkdir(dir, { recursive: true });
  const rootFolder = (id: string) => {
    const root = roots.find((candidate) => candidate.id === id);
    if (root === undefined) throw new Error(`The core has no root '${id}'`);
    return root.dir;
  };
  const worker = setup.workerDisk === true ? await makeWorkerDisk(join(folder, "worker")) : undefined;
  const config = join(folder, "config");
  const app = setup.shipped === true ? join(folder, "app") : REPOSITORY;
  const { command, env } = serverCommand(currentTarget(), app);
  const webFolder = join(folder, "web");
  // The folder the core gets for its configuration is emptied at its start, so a given file has its own.
  const settingsFolder = join(folder, "settings");
  const ownPlugins = setup.plugins === true || setup.prepare !== undefined;
  const pluginsFolder = join(folder, "plugins");
  const extraEnv = {
    ...env,
    FDASH_VERSION: TEST_VERSION,
    FDASH_ROOTS: roots
      .map(
        ({ id, dir, windowsNames, readOnly }) =>
          `${id}=${dir}:${readOnly === true ? "ro" : "rw"}${windowsNames === true ? ":windows" : ""}`,
      )
      .join(","),
    ...(worker === undefined ? {} : { FDASH_WORKER_ENTRY: worker.entry }),
    ...(setup.web === undefined ? {} : { FDASH_WEB_DIR: webFolder }),
    ...(setup.plugins === true ? { FDASH_BUILTIN_PLUGINS_DIR: pluginsFolder } : {}),
    ...(setup.settings === undefined ? {} : { FDASH_CONFIG: join(settingsFolder, "fdash.toml") }),
    ...setup.env,
  };
  let log = "";
  const onStdout = (text: string) => {
    log += text;
  };
  const start = async (port: number, keepState: boolean): Promise<CoreInstance> => {
    const onStderr = pluginCalls();
    const spec = {
      kind: "start",
      command,
      cwd: REPOSITORY,
      port,
      extraEnv,
      keepState,
      onStdout,
      onStderr,
    } as const;
    return (await launch(spec, config, roots)).instance;
  };
  const port = await freePort();
  let instance: CoreInstance;
  try {
    await writeFiles(webFolder, setup.web ?? {});
    if (setup.settings !== undefined)
      await writeFiles(settingsFolder, { "fdash.toml": tomlOf(setup.settings) });
    if (ownPlugins) await copyPlugins(pluginsFolder, setup.network ?? []);
    if (setup.shipped === true) await stageApp(app);
    await setup.prepare?.({ app, media: rootFolder("media"), plugins: pluginsFolder, config });
    if (ownPlugins) await recordPlugins(pluginsFolder);
    instance = await start(port, false);
  } catch (error) {
    await removeFolder(folder);
    throw error;
  }
  const end = async () => {
    try {
      return (await instance.stop()).exitCode;
    } finally {
      await removeFolder(folder);
    }
  };
  let ended: Promise<number | null> | undefined;
  const stop = () => {
    ended ??= end();
    return ended;
  };
  const gone = () => expect.poll(() => isRunning(instance.pid), { timeout: 15_000 }).toBe(false);
  return {
    origin: instance.origin,
    media: rootFolder("media"),
    root: rootFolder,
    config,
    log: () => log,
    get disk() {
      if (worker === undefined) throw new Error("The case did not ask for a disk of the workers");
      return worker.disk;
    },
    request: async (path, init) => {
      const response = await fetch(`${instance.origin}${API_PREFIX}${path}`, init);
      answered(init?.method ?? "GET", path, response.status);
      return response;
    },
    stop,
    kill: async () => {
      if (instance.pid !== undefined) process.kill(instance.pid, "SIGKILL");
      await gone();
    },
    ended: async () => {
      await gone();
      return (await instance.stop()).exitCode;
    },
    startAgain: async () => {
      instance = await start(port, true);
    },
  };
}

/** The plugins of the suite, with the network permission a case needs. */
async function copyPlugins(folder: string, network: readonly string[]): Promise<void> {
  await cp(PLUGINS, folder, { recursive: true });
  const file = join(folder, "tasks/manifest.json");
  const manifest = JSON.parse(await readFile(file, "utf8")) as { permissions: object };
  const permissions = { ...manifest.permissions, network };
  await writeFile(file, JSON.stringify({ ...manifest, permissions }));
}

/** A text, whole number or boolean of JSON is one of TOML too. */
function tomlOf(settings: ConfigSettings): string {
  const sections = Object.entries(settings).map(([name, values]) => {
    const lines = Object.entries(values).map(([key, value]) => `${key} = ${JSON.stringify(value)}\n`);
    return `[${name}]\n${lines.join("")}`;
  });
  return sections.join("\n");
}

async function writeFiles(folder: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const file = join(folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

/** On Windows a process that has just ended may hold its files for a moment. */
const removeFolder = (folder: string) =>
  rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
