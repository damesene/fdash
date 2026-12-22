import { existsSync } from "node:fs";
import { join } from "node:path";
import { type PluginHostEvent, type PluginHostSpec, PluginStore } from "@fdash-app/application";
import {
  InMemoryPluginKvStore,
  InMemoryPluginSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { parseEntryName, type RootId, unwrap, VfsPath } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PLUGIN_HOST_ENTRY } from "../test-support/isolation-core.ts";
import { writeTestPlugin } from "../test-support/plugin-fixtures.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { nodePluginDependencies } from "./plugin-dependencies.ts";

/**
 * Real plugin host processes (`apps/plugin-host` from sources) started by `ForkPluginHostPool`
 * under the Node permission model: handshake, calls, crashes, hangs and kills (invalid messages: `fork-plugin-host-pool.process.test.ts`).
 */
const REPOSITORY = join(PLUGIN_HOST_ENTRY, "..", "..", "..", "..");
const caller = { userId: "owner", displayName: "Owner" };

describe("plugin host processes", () => {
  let dir: TempDir;
  let pool: ReturnType<typeof nodePluginDependencies>["hosts"];
  let events: PluginHostEvent[];

  const spec = (pluginId: string): PluginHostSpec => ({
    pluginId,
    version: "1.0.0",
    location: join(dir.path, pluginId),
    serverEntry: "server.js",
    runtime: "js",
    network: false,
  });
  const call = (pluginId: string, command: string, timeoutMs = 5_000) =>
    pool.call({
      pluginId,
      call: {
        method: "commands.invoke",
        commandId: `${pluginId}.${command}`,
        context: { selection: [], layout: "dual", pointer: "fine" },
      },
      caller,
      timeoutMs,
    });
  const message = (text: string) => ({ type: "showMessage", level: "info", text });
  const exitOf = (pluginId: string) =>
    new Promise<PluginHostEvent>((resolve) => {
      const check = setInterval(() => {
        const event = events.find(
          (candidate) => candidate.type === "exited" && candidate.pluginIds.includes(pluginId),
        );
        if (event !== undefined) {
          clearInterval(check);
          resolve(event);
        }
      }, 20);
    });

  beforeEach(() => {
    dir = createTempDir("plugin-hosts");
    events = [];
    pool = nodePluginDependencies({
      configDir: dir.path,
      builtinDir: dir.path,
      hostEntry: PLUGIN_HOST_ENTRY,
      runtimeArgs: ["--conditions=@fdash-app/source"],
      hostReadPaths: [REPOSITORY],
      version: "test",
      logger: new RecordingLogger(),
      callTimeoutMs: 5_000,
      idleMs: 60_000,
      store: new PluginStore({
        kv: new InMemoryPluginKvStore(),
        settings: new InMemoryPluginSettingsRepository(),
      }),
    }).hosts;
    pool.onEvent((event) => events.push(event));
  });
  afterEach(async () => {
    await pool.stopAll();
    dir.remove();
  });

  it("starts a host, answers the handshake and runs calls in it, not in the server", async () => {
    writeTestPlugin(dir.path, "echo", { requires: ["commands"] });
    expect(unwrap(await pool.activate(spec("echo")))).toEqual({
      sdkVersion: "0.1.0",
      requires: ["commands"],
      uses: [],
    });
    expect(
      unwrap(
        await pool.call({
          pluginId: "echo",
          call: { method: "lifecycle.activate", event: "onStartup" },
          caller,
          timeoutMs: 5_000,
        }),
      ),
    ).toBeUndefined();
    expect(unwrap(await call("echo", "echo"))).toEqual(message("selected 0"));
    expect(unwrap(await call("echo", "pid"))).not.toEqual(message(String(process.pid)));
    const unknown = await call("echo", "nope");
    expect(unknown.ok ? undefined : unknown.error).toMatchObject({
      code: "PLUGIN_ERROR",
      details: { reason: "notFound" },
    });
  });

  it("computes column values in the host, entries mapped to the runtime's paths (SDK 0.5)", async () => {
    writeTestPlugin(dir.path, "echo", { requires: ["commands"] });
    unwrap(await pool.activate(spec("echo")));
    const path = (name: string) => VfsPath.fromSegments("files" as RootId, [unwrap(parseEntryName(name))]);
    const values = await pool.call({
      pluginId: "echo",
      call: {
        method: "columns.compute",
        columnId: "echo.size",
        entries: [
          { path: path("a.txt"), kind: "file", size: 3, mtimeMs: 1 },
          { path: path("d"), kind: "directory" },
        ],
      },
      caller,
      timeoutMs: 5_000,
    });
    expect(unwrap(values)).toEqual(["echo.size:file:a.txt:3", "echo.size:directory:d:-"]);
  });

  it("reports a crash once, fails the call in flight and keeps other hosts running", async () => {
    writeTestPlugin(dir.path, "crashy");
    writeTestPlugin(dir.path, "steady");
    unwrap(await pool.activate(spec("crashy")));
    unwrap(await pool.activate(spec("steady")));
    const crashed = await call("crashy", "crash");
    expect(crashed.ok ? undefined : crashed.error.code).toBe("PLUGIN_ERROR");
    expect(await exitOf("crashy")).toEqual({ type: "exited", pluginIds: ["crashy"], reason: "crashed" });
    expect(unwrap(await call("steady", "echo"))).toEqual(message("selected 0"));
    expect(events.filter((event) => event.type === "exited")).toHaveLength(1);
  });

  it("times out a hung call without stopping the host, and kills it on request", async () => {
    writeTestPlugin(dir.path, "hung");
    unwrap(await pool.activate(spec("hung")));
    const hung = await call("hung", "hang", 300);
    expect(hung.ok ? undefined : hung.error.details).toMatchObject({ reason: "timeout" });
    await pool.kill("hung");
    expect(await exitOf("hung")).toMatchObject({ reason: "stopped" });
    const after = await call("hung", "echo");
    expect(after.ok ? undefined : after.error.details).toMatchObject({ reason: "stopped" });
  });

  it("denies plugin code writes under the permission model", async () => {
    writeTestPlugin(dir.path, "writer");
    unwrap(await pool.activate(spec("writer")));
    const target = join(dir.path, "writer", "out.txt");
    const written = await call("writer", "write");
    expect(written.ok ? undefined : written.error.message).toMatch(
      /ERR_ACCESS_DENIED|Access to this API has been restricted/,
    );
    expect(existsSync(target)).toBe(false);
  });

  it("reports a plugin that cannot be loaded and leaves no host behind", async () => {
    writeTestPlugin(dir.path, "broken", { serverCode: "export default {" });
    const failed = await pool.activate(spec("broken"));
    expect(failed.ok ? undefined : failed.error.details).toMatchObject({ reason: "loadFailed" });
    const after = await call("broken", "echo");
    expect(after.ok ? undefined : after.error.details).toMatchObject({ reason: "stopped" });
  });

  it("releases a host gracefully: deactivate, then the process ends", async () => {
    writeTestPlugin(dir.path, "polite");
    unwrap(await pool.activate(spec("polite")));
    await pool.release("polite");
    expect(await exitOf("polite")).toMatchObject({ reason: "stopped" });
  });
});
