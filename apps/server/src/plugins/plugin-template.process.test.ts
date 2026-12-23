import { execFile } from "node:child_process";
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { FsPluginDiscovery, FsPluginPackageManager } from "@fdash-app/adapters-node";
import { PluginStore } from "@fdash-app/application";
import {
  FakeClock,
  InMemoryPluginKvStore,
  InMemoryPluginSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { unwrap } from "@fdash-app/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHILD_RUNTIME_ARGS, PLUGIN_HOST_ENTRY } from "../test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { nodePluginDependencies } from "./plugin-dependencies.ts";

/**
 * The published plugin SDK and the plugin template, end to end (m5-plan item 22): the SDK and
 * its contracts are packed as they would be published (`pnpm pack`, nothing leaves the machine),
 * the template is copied out of the repository into a project of its own that installs them from
 * the tarballs (the third-party packages from the local store, their metadata fetched only when
 * the store has none, as on a fresh CI runner), type-checks, passes its own contract
 * test, builds and packs a `.fdash-plugin`. That package goes through fdash's install path
 * (stage, confirm, apply at the next start, discovery) and its built server code answers in a
 * real plugin host.
 */
const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
const TEMPLATE = join(REPOSITORY, "templates", "plugin");
const run = promisify(execFile);
const caller = { userId: "owner", displayName: "Owner" };

/** The environment of a child pnpm: without the settings the pnpm running this test passes down. */
const childEnv = Object.fromEntries(
  // biome-ignore lint/style/noProcessEnv: the child pnpm needs this process's PATH and home.
  Object.entries(process.env).filter(([key]) => !key.toLowerCase().startsWith("npm_config_")),
);

/**
 * The program behind `pnpm`: on Windows the command on the PATH is a script `execFile` cannot start,
 * so the pnpm running this test is used (`npm_execpath`).
 */
function pnpmProgram(): [string, ...string[]] {
  // biome-ignore lint/style/noProcessEnv: read here, where Windows ignores the case; Vitest copies it in capitals.
  const program = process.env.npm_execpath;
  if (process.platform !== "win32" || program === undefined) return ["pnpm"];
  return /\.[cm]?js$/.test(program) ? [process.execPath, program] : [program];
}

async function pnpm(cwd: string, ...args: string[]): Promise<string> {
  try {
    const [program, ...leading] = pnpmProgram();
    const { stdout } = await run(program, [...leading, ...args], {
      cwd,
      env: childEnv,
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message: string };
    throw new Error(
      `pnpm ${args.join(" ")} failed in ${cwd}:\n${failed.stdout ?? ""}\n${failed.stderr ?? failed.message}`,
    );
  }
}

describe("plugin template against the packed SDK", () => {
  let dir: TempDir;
  let project: string;
  let packageFile: string;

  beforeAll(async () => {
    dir = createTempDir("plugin-template");
    // With "/" on every system: the paths go into JSON and YAML strings.
    const packs = join(dir.path, "packs").replaceAll("\\", "/");
    // `prepack` builds the package (`tsc -b`, nothing to do after the repository's build).
    await pnpm(join(REPOSITORY, "packages", "contracts"), "pack", "--pack-destination", packs);
    await pnpm(join(REPOSITORY, "packages", "plugin-sdk"), "pack", "--pack-destination", packs);
    project = join(dir.path, "word-count");
    cpSync(TEMPLATE, project, {
      recursive: true,
      filter: (source) => !/[\\/](node_modules|dist)$|\.fdash-plugin$/.test(source),
    });
    const json = JSON.parse(readFileSync(join(project, "package.json"), "utf8")) as {
      devDependencies: Record<string, string>;
    };
    json.devDependencies["@fdash-app/plugin-sdk"] = `file:${packs}/fdash-app-plugin-sdk-0.5.0.tgz`;
    writeFileSync(join(project, "package.json"), JSON.stringify(json, null, 2));
    // A project of its own (not part of the repository's workspace); the SDK's dependency on the
    // unpublished contracts comes from its tarball too.
    writeFileSync(
      join(project, "pnpm-workspace.yaml"),
      `packages: []\noverrides:\n  "@fdash-app/contracts": "file:${packs}/fdash-app-contracts-0.5.0.tgz"\n`,
    );
    await pnpm(project, "install", "--prefer-offline");
    await pnpm(project, "run", "typecheck");
    await pnpm(project, "exec", "vitest", "run", "--maxWorkers=1");
    await pnpm(project, "run", "build");
    await pnpm(project, "run", "package");
    packageFile = join(project, "word-count-1.1.0.fdash-plugin");
  }, 240_000);

  afterAll(() => dir.remove());

  it("installs the SDK with its entries and only its published files", () => {
    const sdk = join(project, "node_modules", "@fdash-app", "plugin-sdk");
    const json = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8")) as {
      license: string;
      exports: Record<string, Record<string, string>>;
      dependencies: Record<string, string>;
    };
    expect(json.license).toBe("Apache-2.0");
    expect(Object.keys(json.exports)).toEqual([
      "./server",
      "./web",
      "./testing",
      "./page/fdash-theme.js",
      "./page/fdash-page.css",
      "./vite",
    ]);
    // The page head script that applies fdash's theme before the first paint (m6-plan item 17) and
    // the base styles of every page, and the Vite configuration of pages (m6 item 18, A1).
    expect(readdirSync(join(sdk, "page")).sort()).toEqual(["fdash-page.css", "fdash-theme.js"]);
    expect(readdirSync(join(sdk, "vite")).sort()).toEqual(["index.d.ts", "index.js"]);
    // Published without the repository's source condition, with the contracts at its own version.
    expect(JSON.stringify(json.exports)).not.toContain("@fdash-app/source");
    expect(json.dependencies).toEqual({ "@fdash-app/contracts": "0.5.0" });
    expect(
      readdirSync(join(sdk, "dist"), { recursive: true }).some((file) => String(file).endsWith(".test.js")),
    ).toBe(false);
  });

  it("builds a package fdash stages, installs at the next start and runs in a plugin host", async () => {
    const config = dir.path;
    const logger = new RecordingLogger();
    const pluginsDir = join(config, "plugins");
    const manager = new FsPluginPackageManager({
      pluginsDir,
      builtinDir: join(config, "builtin"),
      dataDir: join(config, "plugin-data"),
      offer: {
        sdkVersions: ["0.5.0"],
        capabilities: ["commands", "tasks", "files.read", "job.progress", "frame.v2"],
      },
      clock: new FakeClock(1_000),
      logger,
    });
    const bytes = readFileSync(packageFile);
    const staged = unwrap(
      await manager.stageInstall({
        fileName: "word-count-1.1.0.fdash-plugin",
        sizeBytes: bytes.length,
        data: (async function* () {
          yield new Uint8Array(bytes);
        })(),
      }),
    );
    expect(staged).toMatchObject({
      pluginId: "word-count",
      version: "1.1.0",
      permissions: { fs: "read", network: [] },
    });
    unwrap(await manager.commit(staged.token));
    expect((await manager.applyPending()).map((change) => change.error)).toEqual([undefined]);
    const discovered = await new FsPluginDiscovery({
      builtinDir: join(config, "builtin"),
      installedDir: pluginsDir,
      logger,
    }).discover();
    expect(discovered).toMatchObject([
      { kind: "valid", source: "installed", manifest: { id: "word-count" } },
    ]);
    const location = join(pluginsDir, "word-count", "1.1.0");
    const packaged = readdirSync(location, { recursive: true }).map((file) =>
      String(file).replaceAll("\\", "/"),
    );
    expect(packaged.sort()).toEqual([
      "LICENSE",
      "README.md",
      "dist",
      "dist/server.js",
      "dist/ui",
      // The page bundle's third-party licences (Vite `build.license`, plugin-sdk `pageViteConfig`).
      "dist/ui/THIRD-PARTY-LICENSES.md",
      "dist/ui/assets",
      expect.stringMatching(/^dist\/ui\/assets\/index-[\w-]+\.js$/),
      "dist/ui/fdash-page.css",
      "dist/ui/fdash-theme.js",
      "dist/ui/index.html",
      "icons",
      "icons/count.svg",
      "manifest.json",
    ]);

    const pool = nodePluginDependencies({
      configDir: config,
      builtinDir: join(config, "builtin"),
      hostEntry: PLUGIN_HOST_ENTRY,
      runtimeArgs: [...CHILD_RUNTIME_ARGS],
      hostReadPaths: [REPOSITORY],
      version: "test",
      logger,
      callTimeoutMs: 5_000,
      idleMs: 60_000,
      store: new PluginStore({
        kv: new InMemoryPluginKvStore(),
        settings: new InMemoryPluginSettingsRepository(),
      }),
    }).hosts;
    try {
      const spec = {
        pluginId: "word-count",
        version: "1.1.0",
        location,
        serverEntry: "dist/server.js",
        runtime: "js" as const,
      };
      expect(unwrap(await pool.activate(spec))).toEqual({
        sdkVersion: "0.5.0",
        requires: ["commands", "tasks", "files.read", "job.progress", "frame.v2"],
        uses: [],
      });
      const answer = await pool.call({
        pluginId: "word-count",
        call: {
          method: "commands.invoke",
          commandId: "word-count.count",
          context: { selection: [], layout: "dual", pointer: "fine" },
        },
        caller,
        timeoutMs: 5_000,
      });
      expect(unwrap(answer)).toEqual({
        type: "showMessage",
        level: "info",
        text: "Select the text files to count first.",
      });
    } finally {
      await pool.stopAll();
    }
  });
});
