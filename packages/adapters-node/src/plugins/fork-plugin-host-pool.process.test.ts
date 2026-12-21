import type {
  ExitListener,
  IncomingBinaryStream,
  ManagedProcess,
  OutgoingBinaryStream,
  PluginHostEvent,
  PluginHostSpec,
  ProcessSpec,
} from "@fdash/application";
import { createTransportPair, type InMemoryTransport, RecordingLogger } from "@fdash/application/testing";
import { describe, expect, it } from "vitest";
import { SYSTEM_POOL_TIMERS } from "../process/system-pool-timers.ts";
import { ForkPluginHostPool } from "./fork-plugin-host-pool.ts";

/** A plugin host process played by the test over an in-memory link. */
class FakeHost implements ManagedProcess {
  readonly pid = 4343;
  readonly signals: string[] = [];
  /** Ignores SIGTERM and closing the link, like a host stuck in plugin code. */
  stubborn = false;
  readonly host: InMemoryTransport;
  readonly #link: InMemoryTransport;
  #exit: ExitListener | undefined;

  constructor() {
    const [core, host] = createTransportPair();
    this.#link = core;
    this.host = host;
  }
  send(message: unknown): boolean {
    return this.#link.send(message);
  }
  onMessage(listener: (message: unknown) => void): void {
    this.#link.onMessage(listener);
  }
  onConnect(listener: () => void): void {
    this.#link.onConnect(listener);
  }
  onDisconnect(listener: () => void): void {
    this.#link.onDisconnect(listener);
  }
  openStream(): OutgoingBinaryStream {
    return this.#link.openStream();
  }
  onStream(listener: (stream: IncomingBinaryStream) => void): void {
    this.#link.onStream(listener);
  }
  close(): void {
    this.#link.close();
    if (!this.stubborn) this.exit(0);
  }
  onExit(listener: ExitListener): void {
    this.#exit = listener;
  }
  kill(signal: "SIGTERM" | "SIGKILL"): void {
    this.signals.push(signal);
    if (signal === "SIGKILL" || !this.stubborn) this.exit(null, signal);
  }
  exit(code: number | null, signal: string | null = null): void {
    const listener = this.#exit;
    this.#exit = undefined;
    listener?.(code, signal);
  }
}

const caller = { userId: "owner", displayName: "Owner" };
const spec = (overrides: Partial<PluginHostSpec> = {}): PluginHostSpec => ({
  pluginId: "echo",
  version: "1.0.0",
  location: "/app/plugins/echo",
  serverEntry: "dist/server.js",
  runtime: "js",
  network: false,
  ...overrides,
});

function setup(answer: (host: FakeHost, message: unknown) => void = replyToHello) {
  const hosts: FakeHost[] = [];
  const specs: ProcessSpec[] = [];
  const events: PluginHostEvent[] = [];
  const pool = new ForkPluginHostPool({
    launcher: {
      spawn: (processSpec) => {
        specs.push(processSpec);
        const host = new FakeHost();
        host.host.onMessage((message) => answer(host, message));
        hosts.push(host);
        return host;
      },
    },
    hostEntry: "/app/apps/plugin-host/dist/main.js",
    hostReadPaths: ["/app"],
    hello: { hostVersion: "1.2.3", sdkVersions: ["0.1.0"], capabilities: ["commands"] },
    logger: new RecordingLogger(),
    timers: SYSTEM_POOL_TIMERS,
    handshakeTimeoutMs: 100,
    stopGraceMs: 20,
  });
  pool.onEvent((event) => events.push(event));
  return { pool, hosts, specs, events };
}

function replyToHello(host: FakeHost, message: unknown): void {
  const request = message as { type?: string; id?: number; method?: string; params?: { args?: unknown } };
  if (request.type === "hello") {
    host.host.send({ type: "helloReply", sdkVersion: "0.1.0", requires: [], uses: [] });
  } else if (request.method === "echo") {
    host.host.send({ jsonrpc: "2.0", id: request.id, result: request.params?.args ?? null });
  } else if (request.method === "deactivate") {
    host.host.send({ jsonrpc: "2.0", id: request.id, result: null });
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("ForkPluginHostPool", () => {
  it("starts the host under the permission model and passes the handshake answer on", async () => {
    const { pool, specs } = setup();
    expect(await pool.activate(spec())).toEqual({
      ok: true,
      value: { sdkVersion: "0.1.0", requires: [], uses: [] },
    });
    expect(specs[0]).toEqual({
      entry: "/app/apps/plugin-host/dist/main.js",
      args: ["--fdash-plugin=echo", "--plugin-dir=/app/plugins/echo", "--plugin-entry=dist/server.js"],
      permissions: {
        fsRead: ["/app", "/app/plugins/echo"],
        fsWrite: [],
        allowNetwork: false,
        allowChildProcess: false,
        allowWorkers: false,
      },
    });
    expect((await pool.activate(spec({ pluginId: "net", network: true }))).ok).toBe(true);
    expect(specs[1]?.permissions?.allowNetwork).toBe(true);
  });

  it("sends calls with the caller and answers them; an unknown plugin is not active", async () => {
    const { pool } = setup();
    await pool.activate(spec());
    expect(
      await pool.call({ pluginId: "echo", method: "echo", params: [1], caller, timeoutMs: 100 }),
    ).toEqual({
      ok: true,
      value: [1],
    });
    const missing = await pool.call({ pluginId: "other", method: "echo", params: 1, caller, timeoutMs: 100 });
    expect(missing.ok ? undefined : missing.error.details).toMatchObject({ reason: "stopped" });
  });

  it("times out an unanswered call with reason timeout and keeps the host", async () => {
    const { pool, hosts } = setup();
    await pool.activate(spec());
    const late = await pool.call({ pluginId: "echo", method: "silent", params: null, caller, timeoutMs: 20 });
    expect(late.ok ? undefined : late.error.details).toMatchObject({ pluginId: "echo", reason: "timeout" });
    expect(hosts[0]?.signals).toEqual([]);
  });

  it("kills a host that sends an invalid message and reports a protocol error", async () => {
    const { pool, hosts, events } = setup((host, message) => {
      if ((message as { type?: string }).type === "hello") host.host.send({ type: "helloReply" });
    });
    const answer = await pool.activate(spec());
    expect(answer.ok ? undefined : answer.error.code).toBe("PLUGIN_ERROR");
    expect(hosts[0]?.signals).toContain("SIGKILL");
    await settle();
    expect(events).toEqual([{ type: "exited", pluginIds: ["echo"], reason: "protocolError" }]);
  });

  it("fails the call in flight when the host crashes and reports the crash once", async () => {
    const { pool, hosts, events } = setup();
    await pool.activate(spec());
    const pending = pool.call({ pluginId: "echo", method: "silent", params: null, caller, timeoutMs: 1_000 });
    hosts[0]?.exit(3);
    const crashed = await pending;
    expect(crashed.ok ? undefined : crashed.error.details).toMatchObject({ reason: "crashed" });
    await settle();
    expect(events).toEqual([{ type: "exited", pluginIds: ["echo"], reason: "crashed" }]);
  });

  it("refuses a WebAssembly plugin and a host that does not answer the handshake", async () => {
    const { pool, hosts } = setup(() => undefined);
    const wasm = await pool.activate(spec({ runtime: "wasm", serverEntry: "plugin.wasm" }));
    expect(wasm.ok ? undefined : wasm.error.details).toMatchObject({ reason: "runtime" });
    expect(hosts).toHaveLength(0);
    const silent = await pool.activate(spec());
    expect(silent.ok ? undefined : silent.error.details).toMatchObject({ reason: "timeout" });
    expect(hosts[0]?.signals).toEqual(["SIGKILL"]);
  });

  it("reports loadFailed with the plugin's message", async () => {
    const { pool } = setup((host) => host.host.send({ type: "loadFailed", message: "SyntaxError" }));
    const failed = await pool.activate(spec());
    expect(failed.ok ? undefined : failed.error).toMatchObject({
      message: "SyntaxError",
      details: { reason: "loadFailed" },
    });
  });

  it("forwards log lines as events", async () => {
    const { pool, hosts, events } = setup();
    await pool.activate(spec());
    hosts[0]?.host.send({ type: "log", level: "warn", message: "slow disk" });
    await settle();
    expect(events).toEqual([{ type: "log", pluginId: "echo", level: "warn", message: "slow disk" }]);
  });

  it("releases with deactivate and closing the link, escalating to SIGTERM and SIGKILL", async () => {
    const { pool, hosts, events } = setup();
    await pool.activate(spec());
    await pool.activate(spec({ pluginId: "stuck" }));
    const stuck = hosts[1];
    if (stuck !== undefined) stuck.stubborn = true;
    await pool.stopAll();
    expect(hosts[0]?.signals).toEqual([]);
    expect(stuck?.signals).toEqual(["SIGTERM", "SIGKILL"]);
    await settle();
    expect(events).toEqual([
      { type: "exited", pluginIds: ["echo"], reason: "stopped" },
      { type: "exited", pluginIds: ["stuck"], reason: "stopped" },
    ]);
  });
});
