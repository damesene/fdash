import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PluginStore } from "@fdash-app/application";
import {
  InMemoryPluginKvStore,
  InMemoryPluginSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { unwrap } from "@fdash-app/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHILD_RUNTIME_ARGS } from "../test-support/isolation-core.ts";
import { TEST_PLUGIN_RUNTIMES, writeTestPlugin } from "../test-support/plugin-fixtures.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { nodePluginDependencies } from "./plugin-dependencies.ts";

const REPOSITORY = join(import.meta.dirname, "..", "..", "..", "..");
const ENTRY = "apps/plugin-host/dist/main.js";

interface Bundler {
  bundleRuntime(options: {
    readonly repo: string;
    readonly target: string;
    readonly entries: readonly string[];
  }): Promise<Set<string>>;
}

/**
 * The plugin host as it ships: one bundled file and the bindings generator next to it
 * (docs/architecture.md "Runtime bundles"). It may read only the bundle's folder and the plugin's,
 * so a lookup that still needs the repository or its `node_modules` fails here.
 */
describe("the bundled plugin host", () => {
  let dir: TempDir;
  let app: string;
  let pool: ReturnType<typeof nodePluginDependencies>["hosts"];

  beforeAll(async () => {
    dir = createTempDir("plugin-bundled-host");
    app = join(dir.path, "app");
    const bundler = (await import(
      pathToFileURL(join(REPOSITORY, "tooling/docker/bundle-runtime.mjs")).href
    )) as Bundler;
    await bundler.bundleRuntime({ repo: REPOSITORY, target: app, entries: [ENTRY] });
    writeFileSync(join(app, "package.json"), '{ "type": "module" }');
    pool = nodePluginDependencies({
      configDir: dir.path,
      builtinDir: dir.path,
      hostEntry: join(app, ENTRY),
      runtimeArgs: [...CHILD_RUNTIME_ARGS],
      hostReadPaths: [app],
      version: "test",
      logger: new RecordingLogger(),
      callTimeoutMs: 20_000,
      idleMs: 60_000,
      store: new PluginStore({
        kv: new InMemoryPluginKvStore(),
        settings: new InMemoryPluginSettingsRepository(),
      }),
    }).hosts;
  }, 60_000);

  afterAll(async () => {
    await pool.stopAll();
    dir.remove();
  });

  it.each(TEST_PLUGIN_RUNTIMES)("runs a %s plugin", { timeout: 60_000 }, async (runtime) => {
    const pluginId = `bundled-${runtime}`;
    writeTestPlugin(dir.path, pluginId, { runtime });
    unwrap(
      await pool.activate({
        pluginId,
        version: "1.0.0",
        location: join(dir.path, pluginId),
        serverEntry: runtime === "wasm" ? "plugin.wasm" : "server.js",
        runtime,
      }),
    );
    const answer = await pool.call({
      pluginId,
      call: {
        method: "commands.invoke",
        commandId: `${pluginId}.echo`,
        context: { selection: [], layout: "dual", pointer: "fine" },
      },
      caller: { userId: "owner", displayName: "Owner" },
      timeoutMs: 20_000,
    });
    expect(unwrap(answer)).toMatchObject({ type: "showMessage" });
  });
});
