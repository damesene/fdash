import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type CoreInstance, launch } from "@fdash-app/bench/core-target";
import { freePort } from "@fdash-app/bench/free-port";
import { API_PREFIX } from "@fdash-app/contracts";
import { afterAll, beforeAll, expect } from "vitest";
import { currentTarget, REPOSITORY, serverCommand, stageApp } from "./target.ts";

/** The version every core of the suite is told to be. */
export const TEST_VERSION = "0.0.0-conformance";

/** A running core with one writable root `media`, in a folder of its own. */
export interface TestedCore {
  readonly origin: string;
  /** The folder of the root `media`. */
  readonly media: string;
  /** The folder of its configuration and state. */
  readonly config: string;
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
  /** Settings of `fdash.yaml`. */
  readonly settings?: Readonly<Record<string, unknown>>;
  /** Runs it from an application folder as it ships, not from the repository, which plugins may then not read. */
  readonly shipped?: boolean;
  /** Runs before the first start; the plugins of the suite are a copy then. */
  readonly prepare?: (folders: CoreFolders) => Promise<void>;
}

/** Where a core will find its things. */
export interface CoreFolders {
  readonly app: string;
  readonly media: string;
  /** The built-in plugins, a folder each. */
  readonly plugins: string;
  readonly config: string;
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
async function startTestedCore(setup: CoreSetup): Promise<TestedCore> {
  const parent = join(REPOSITORY, ".test-tmp");
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(join(parent, "conformance-"));
  const media = join(folder, "media");
  await mkdir(media);
  const config = join(folder, "config");
  const app = setup.shipped === true ? join(folder, "app") : REPOSITORY;
  const { command, env } = serverCommand(currentTarget(), app);
  const webFolder = join(folder, "web");
  // The folder the core gets for its configuration is emptied at its start, so a given file has its own.
  const settingsFolder = join(folder, "settings");
  const ownPlugins = setup.network !== undefined || setup.prepare !== undefined;
  const pluginsFolder = ownPlugins ? join(folder, "plugins") : PLUGINS;
  const extraEnv = {
    ...env,
    FDASH_VERSION: TEST_VERSION,
    ...(setup.web === undefined ? {} : { FDASH_WEB_DIR: webFolder }),
    ...(setup.plugins === true ? { FDASH_BUILTIN_PLUGINS_DIR: pluginsFolder } : {}),
    ...(setup.settings === undefined ? {} : { FDASH_CONFIG: join(settingsFolder, "fdash.yaml") }),
    ...setup.env,
  };
  const start = async (port: number, keepState: boolean): Promise<CoreInstance> => {
    const spec = { kind: "start", command, cwd: REPOSITORY, port, extraEnv, keepState } as const;
    return (await launch(spec, config, [{ id: "media", dir: media }])).instance;
  };
  const port = await freePort();
  let instance: CoreInstance;
  try {
    await writeFiles(webFolder, setup.web ?? {});
    // JSON is YAML too.
    if (setup.settings !== undefined)
      await writeFiles(settingsFolder, { "fdash.yaml": JSON.stringify(setup.settings) });
    if (ownPlugins) await copyPlugins(pluginsFolder, setup.network ?? []);
    if (setup.shipped === true) await stageApp(currentTarget(), app);
    await setup.prepare?.({ app, media, plugins: pluginsFolder, config });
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
    media,
    config,
    request: (path, init) => fetch(`${instance.origin}${API_PREFIX}${path}`, init),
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

export function isRunning(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The plugins of the suite, with the network permission a case needs. */
async function copyPlugins(folder: string, network: readonly string[]): Promise<void> {
  await cp(PLUGINS, folder, { recursive: true });
  const file = join(folder, "tasks/manifest.json");
  const manifest = JSON.parse(await readFile(file, "utf8")) as { permissions: object };
  const permissions = { ...manifest.permissions, network };
  await writeFile(file, JSON.stringify({ ...manifest, permissions }));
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
