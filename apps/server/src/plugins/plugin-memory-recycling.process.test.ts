import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Core } from "@fdash-app/core-api";
import { OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIsolationCore, type IsolationCore } from "../test-support/isolation-core.ts";
import { writeTestPlugin } from "../test-support/plugin-fixtures.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

/** Above a host's own resident memory (run from sources), below it after `hog`. */
const LIMIT_MEGABYTES = 192;
/** What `hog` keeps: buffers outside the heap, filled so their pages are resident. */
const GROWN_MEGABYTES = 256;

/**
 * A plugin that grows: `hog` keeps {@link GROWN_MEGABYTES} of buffers for the life of its process
 * (not counted by the heap limit, as a WebAssembly codec's memory is not), `pid` says which
 * process serves it.
 */
const GROWING_PLUGIN = `
const kept = [];
export default {
  create() {
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.1.0", requires: [], uses: [] }),
        activate() {},
        deactivate() {},
      },
      commands: {
        invoke(call, request) {
          const name = request.commandId.slice(request.commandId.indexOf(".") + 1);
          if (name === "hog") {
            for (let index = 0; index < ${GROWN_MEGABYTES / 16}; index += 1) kept.push(Buffer.alloc(16 * 1024 * 1024, 1));
            return { tag: "showMessage", val: { level: "info", text: "kept " + kept.length * 16 + " MB" } };
          }
          return { tag: "showMessage", val: { level: "info", text: String(process.pid) } };
        },
      },
    };
  },
};
`;

/**
 * A plugin host above `plugins.recycleAboveMegabytes` after a call is started afresh before the
 * next one (ADR-0034 follow-up d): the call itself succeeds, the next runs in a new process, and a
 * host that stays below keeps its process.
 */
describe("plugin host memory recycling", { timeout: 60_000 }, () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;

  beforeEach(() => {
    dir = createTempDir("plugin-memory");
    mkdirSync(join(dir.path, "media"), { recursive: true });
    writeTestPlugin(join(dir.path, "builtin"), "grower", { serverCode: GROWING_PLUGIN });
  });

  afterEach(async () => {
    await isolated?.close();
    isolated = undefined;
    dir.remove();
  });

  async function start(): Promise<Core> {
    isolated = await createIsolationCore(dir.path, {
      builtinPluginsDir: join(dir.path, "builtin"),
      pluginRecycleAboveMegabytes: LIMIT_MEGABYTES,
    });
    return isolated.core;
  }

  const invoke = async (core: Core, command: string) => {
    const outcome = unwrap(
      await core.useCases.invokePluginCommand.execute(OWNER_IDENTITY, "grower", `grower.${command}`, {
        selection: [],
        layout: "dual",
        pointer: "fine",
      }),
    );
    if (outcome.type !== "message") throw new Error(`expected a message, got ${outcome.type}`);
    return outcome.text;
  };

  /** Waits until the plugin's host was stopped, at most 10 s. */
  async function untilInactive(core: Core): Promise<void> {
    const until = Date.now() + 10_000;
    while (core.pluginHosts.isActive("grower")) {
      if (Date.now() > until) throw new Error("The plugin host is still running");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  it("starts a host above the limit afresh after its call, and keeps one below it", async () => {
    const core = await start();
    const first = await invoke(core, "pid");
    // Below the limit: the same process serves the next call.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await invoke(core, "pid")).toBe(first);

    expect(await invoke(core, "hog")).toBe(`kept ${GROWN_MEGABYTES} MB`);
    await untilInactive(core);
    const next = await invoke(core, "pid");
    expect(next).not.toBe(first);
    expect(isolated?.logger.records).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "Plugin host above its memory limit; starting it afresh",
        fields: expect.objectContaining({ pluginId: "grower", limitMegabytes: LIMIT_MEGABYTES }) as unknown,
      }),
    );
    // Recycling is no failure: the plugin stays enabled and no crash was logged.
    expect(unwrap(await core.plugins.get("grower")).status).toBe("enabled");
    expect(
      isolated?.logger.records.some((record) => record.message === "Plugin host ended unexpectedly"),
    ).toBe(false);
  });
});
