import type {
  ExitListener,
  IncomingBinaryStream,
  ManagedProcess,
  OutgoingBinaryStream,
  PluginHostEvent,
  PluginHostSpec,
  ProcessSpec,
} from "@fdash-app/application";
import { PluginStore } from "@fdash-app/application";
import {
  createTransportPair,
  InMemoryPluginKvStore,
  InMemoryPluginSettingsRepository,
  type InMemoryTransport,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { OWNER_USER_ID } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { SYSTEM_POOL_TIMERS } from "../process/system-pool-timers.ts";
import { ForkPluginHostPool, type ForkPluginHostPoolOptions } from "./fork-plugin-host-pool.ts";

/** A plugin host process played by the test over an in-memory link. */
class FakeHost implements ManagedProcess {
  readonly pid = 4343;
  readonly signals: string[] = [];
  /** Ignores SIGTERM and closing the link, like a host stuck in plugin code. */
  stubborn = false;
  /** Hangs in the kernel: not even SIGKILL ends it. */
  stuck = false;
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
    if (!this.stuck && (signal === "SIGKILL" || !this.stubborn)) this.exit(null, signal);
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
  ...overrides,
});
const command = (commandId: string) =>
  ({
    method: "commands.invoke",
    commandId,
    context: { selection: [], layout: "dual", pointer: "fine" },
  }) as const;

interface RpcMessage {
  readonly id?: number;
  readonly method?: string;
  readonly params?: {
    readonly call?: { readonly id: number };
    readonly request?: { readonly commandId: string };
  };
  readonly result?: unknown;
}

function setup(
  answer: (host: FakeHost, message: RpcMessage) => void = replyAsPlugin,
  extra: Partial<ForkPluginHostPoolOptions> = {},
) {
  const hosts: FakeHost[] = [];
  const specs: ProcessSpec[] = [];
  const events: PluginHostEvent[] = [];
  const kv = new InMemoryPluginKvStore();
  const pool = new ForkPluginHostPool({
    launcher: {
      spawn: (processSpec) => {
        specs.push(processSpec);
        const host = new FakeHost();
        host.host.onMessage((message) => answer(host, message as RpcMessage));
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
    store: new PluginStore({ kv, settings: new InMemoryPluginSettingsRepository() }),
    ...extra,
  });
  pool.onEvent((event) => events.push(event));
  return { pool, hosts, specs, events, kv };
}

/**
 * A well-behaved plugin: answers the handshake and lifecycle calls, shows the command id as a
 * message, never answers the command `silent`, and for `remember` stores a value through the
 * `kv` host import before it answers.
 */
function replyAsPlugin(host: FakeHost, message: RpcMessage): void {
  const reply = (result: unknown) => host.host.send({ jsonrpc: "2.0", id: message.id, result });
  switch (message.method ?? "") {
    case "lifecycle.hello":
      reply({ sdkVersion: "0.1.0", requires: [], uses: [] });
      return;
    case "lifecycle.activate":
    case "lifecycle.deactivate":
      reply(null);
      return;
    case "commands.invoke": {
      const commandId = message.params?.request?.commandId ?? "";
      if (commandId === "silent") return;
      if (commandId === "remember") {
        const kvId = 9_000 + (message.id ?? 0);
        host.host.onMessage((answer) => {
          if ((answer as RpcMessage).id === kvId) reply({ tag: "none" });
        });
        host.host.send({
          jsonrpc: "2.0",
          id: kvId,
          method: "kv.set",
          params: { call: message.params?.call?.id, scope: "user", key: "last", value: { n: 1 } },
        });
        return;
      }
      reply({ tag: "showMessage", val: { level: "info", text: commandId } });
      return;
    }
    default:
      return;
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
  });

  it("lets only a trusted built-in with the recorded digest start workers, and tells it so (ADR-0034)", async () => {
    const hellos: unknown[] = [];
    const { pool, specs } = setup(
      (host, message) => {
        if (message.method === "lifecycle.hello") hellos.push((message.params as { hello: unknown }).hello);
        replyAsPlugin(host, message);
      },
      {
        trustedWorkerPlugins: [{ pluginId: "renditions", sha256: "good" }],
        digestOf: async (location) => (location === "/app/plugins/renditions" ? "good" : "bad"),
      },
    );
    // The trusted id at its built location; the same id elsewhere (an installed copy); another id.
    await pool.activate(spec({ pluginId: "renditions", location: "/app/plugins/renditions" }));
    await pool.activate(spec({ pluginId: "renditions", location: "/config/plugins/renditions" }));
    await pool.activate(spec({ pluginId: "echo", location: "/app/plugins/renditions" }));
    expect(specs.map((processSpec) => processSpec.permissions?.allowWorkers)).toEqual([true, false, false]);
    expect(hellos.map((hello) => (hello as { capabilities: string[] }).capabilities)).toEqual([
      ["commands", "wasm.threads"],
      ["commands"],
      ["commands"],
    ]);
  });

  it("never grants workers when the digest cannot be computed or nothing is trusted", async () => {
    const failing = setup(replyAsPlugin, {
      trustedWorkerPlugins: [{ pluginId: "renditions", sha256: "good" }],
      digestOf: async () => {
        throw new Error("unreadable");
      },
    });
    await failing.pool.activate(spec({ pluginId: "renditions" }));
    const plain = setup();
    await plain.pool.activate(spec({ pluginId: "renditions" }));
    expect(
      [...failing.specs, ...plain.specs].map((processSpec) => processSpec.permissions?.allowWorkers),
    ).toEqual([false, false]);
  });

  it("renders: serves the file to the plugin's source.read and claims the image stream it names", async () => {
    const renderer = (host: FakeHost, message: RpcMessage) => {
      if (message.method !== "renditions.render") return replyAsPlugin(host, message);
      const arrived = new Map<number, IncomingBinaryStream>();
      host.host.onStream((stream) => arrived.set(stream.id, stream));
      const params = message.params as unknown as {
        call: { id: number };
        request: { source: number; formats: string[] };
      };
      const answered = async (read: RpcMessage) => {
        while (!arrived.has(Number(read.result))) await new Promise((resolve) => setTimeout(resolve, 1));
        const incoming = arrived.get(Number(read.result)) ?? [];
        const source: number[] = [];
        for await (const chunk of incoming) source.push(...chunk);
        const out = host.host.openStream();
        await out.write(Uint8Array.from(source.reverse()));
        await out.end();
        const format = params.request.formats.includes("webp") ? "webp" : "gif";
        host.host.send({
          jsonrpc: "2.0",
          id: message.id,
          result: {
            format,
            width: 2,
            height: 1,
            placeholder: { format: "thumbhash", value: "AQI=" },
            bytes: out.id,
          },
        });
      };
      host.host.onMessage((answer) => {
        if ((answer as RpcMessage).id === 7_000) void answered(answer as RpcMessage);
      });
      host.host.send({
        jsonrpc: "2.0",
        id: 7_000,
        method: "source.read",
        params: { call: params.call.id, mount: params.request.source, offset: 0, length: 16 },
      });
    };
    const { pool } = setup(renderer);
    await pool.activate(spec());
    const render = (formats: readonly ("webp" | "png")[]) =>
      pool.call({
        pluginId: "echo",
        call: {
          method: "renditions.render",
          renditionId: "image",
          source: {
            id: 0x8000_0001,
            source: {
              read: async () => ({
                ok: true,
                value: (async function* () {
                  yield new Uint8Array([1, 2, 3]);
                })(),
              }),
            },
          },
          sourceName: "a.png" as never,
          sourceSize: 3,
          maxEdge: 128,
          formats,
        },
        caller,
        timeoutMs: 1_000,
      });
    const made = await render(["webp"]);
    if (!made.ok) throw new Error(JSON.stringify(made.error));
    expect({ ...made.value, bytes: undefined }).toEqual({
      format: "webp",
      width: 2,
      height: 1,
      placeholder: { format: "thumbhash", value: "AQI=" },
      bytes: undefined,
    });
    const bytes: number[] = [];
    for await (const chunk of made.value.bytes) bytes.push(...chunk);
    expect(bytes).toEqual([3, 2, 1]);
    // An answer in a format the core did not ask for is refused.
    const refused = await render(["png"]);
    expect(refused.ok ? undefined : refused.error.code).toBe("PLUGIN_ERROR");
  });

  it("sends the hello with context host and the plugin id", async () => {
    const seen: RpcMessage[] = [];
    const { pool } = setup((host, message) => {
      seen.push(message);
      replyAsPlugin(host, message);
    });
    await pool.activate(spec());
    expect(seen[0]).toMatchObject({
      method: "lifecycle.hello",
      params: {
        hello: {
          hostVersion: "1.2.3",
          sdkVersions: ["0.1.0"],
          capabilities: ["commands"],
          context: "host",
          pluginId: "echo",
        },
      },
    });
  });

  it("invokes a command with the caller and maps its action; an unknown plugin is not active", async () => {
    const { pool } = setup();
    await pool.activate(spec());
    expect(await pool.call({ pluginId: "echo", call: command("echo.hi"), caller, timeoutMs: 100 })).toEqual({
      ok: true,
      value: { type: "showMessage", level: "info", text: "echo.hi" },
    });
    expect(
      await pool.call({
        pluginId: "echo",
        call: { method: "lifecycle.activate", event: "onStartup" },
        caller,
        timeoutMs: 100,
      }),
    ).toEqual({ ok: true, value: undefined });
    const missing = await pool.call({ pluginId: "other", call: command("x"), caller, timeoutMs: 100 });
    expect(missing.ok ? undefined : missing.error.details).toMatchObject({ reason: "stopped" });
  });

  it("serves the plugin's kv for the caller of the running call", async () => {
    const { pool, kv } = setup();
    await pool.activate(spec());
    expect(
      await pool.call({ pluginId: "echo", call: command("remember"), caller, timeoutMs: 1_000 }),
    ).toEqual({
      ok: true,
      value: { type: "none" },
    });
    expect(await kv.get("echo", { kind: "user", ownerId: OWNER_USER_ID }, "last")).toEqual({
      ok: true,
      value: { n: 1 },
    });
  });

  it("fails a call whose answer does not match the interface", async () => {
    const { pool } = setup((host, message) => {
      if (message.method === "commands.invoke")
        host.host.send({ jsonrpc: "2.0", id: message.id, result: { tag: "explode" } });
      else replyAsPlugin(host, message);
    });
    await pool.activate(spec());
    const bad = await pool.call({ pluginId: "echo", call: command("x"), caller, timeoutMs: 100 });
    expect(bad.ok ? undefined : bad.error.code).toBe("PLUGIN_ERROR");
  });

  it("times out an unanswered call with reason timeout and keeps the host", async () => {
    const { pool, hosts } = setup();
    await pool.activate(spec());
    const late = await pool.call({ pluginId: "echo", call: command("silent"), caller, timeoutMs: 20 });
    expect(late.ok ? undefined : late.error.details).toMatchObject({ pluginId: "echo", reason: "timeout" });
    expect(hosts[0]?.signals).toEqual([]);
  });

  it("kills a host that sends something that is not the protocol and reports a protocol error", async () => {
    const { pool, hosts, events } = setup((host, message) => {
      if (message.method === "lifecycle.hello") host.host.send({ type: "helloReply" });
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
    const pending = pool.call({ pluginId: "echo", call: command("silent"), caller, timeoutMs: 1_000 });
    hosts[0]?.exit(3);
    const crashed = await pending;
    expect(crashed.ok ? undefined : crashed.error.details).toMatchObject({ reason: "crashed" });
    await settle();
    expect(events).toEqual([{ type: "exited", pluginIds: ["echo"], reason: "crashed" }]);
  });

  it("starts a WebAssembly plugin the same way, in the same host entry (ADR-0037)", async () => {
    const { pool, specs } = setup();
    const wasm = await pool.activate(spec({ runtime: "wasm", serverEntry: "plugin.wasm" }));
    expect(wasm.ok).toBe(true);
    expect(specs[0]).toMatchObject({
      entry: "/app/apps/plugin-host/dist/main.js",
      args: ["--fdash-plugin=echo", "--plugin-dir=/app/plugins/echo", "--plugin-entry=plugin.wasm"],
      permissions: { fsRead: ["/app", "/app/plugins/echo"], fsWrite: [], allowWorkers: false },
    });
  });

  it("kills a host that does not answer the handshake", async () => {
    const { pool, hosts } = setup(() => undefined);
    const silent = await pool.activate(spec());
    expect(silent.ok ? undefined : silent.error.details).toMatchObject({ reason: "timeout" });
    expect(hosts[0]?.signals).toEqual(["SIGKILL"]);
  });

  it("reports loadFailed with the plugin's message", async () => {
    const { pool } = setup((host, message) =>
      host.host.send({
        jsonrpc: "2.0",
        id: message.id,
        error: {
          code: -32000,
          message: "SyntaxError",
          data: { code: "pluginError", message: "SyntaxError" },
        },
      }),
    );
    const failed = await pool.activate(spec());
    expect(failed.ok ? undefined : failed.error).toMatchObject({
      message: "SyntaxError",
      details: { reason: "loadFailed" },
    });
  });

  it("forwards log lines as events", async () => {
    const { pool, hosts, events } = setup();
    await pool.activate(spec());
    hosts[0]?.host.send({
      jsonrpc: "2.0",
      method: "log.write",
      params: { level: "warn", message: "slow disk" },
    });
    await settle();
    expect(events).toEqual([{ type: "log", pluginId: "echo", level: "warn", message: "slow disk" }]);
  });

  it("goes on without a host that is still there after it was killed", async () => {
    const logger = new RecordingLogger();
    const { setTimeout, ...timers } = SYSTEM_POOL_TIMERS;
    // Every limit passes a hundred times as fast.
    const fast = { ...timers, setTimeout: (run: () => void, ms: number) => setTimeout(run, ms / 100) };
    const { pool, hosts } = setup(replyAsPlugin, { logger, timers: fast, handshakeTimeoutMs: 10_000 });
    for (const end of [() => pool.stopAll(), () => pool.kill("echo")]) {
      await pool.activate(spec());
      const host = hosts.at(-1);
      if (host === undefined) throw new Error("no host");
      Object.assign(host, { stubborn: true, stuck: true });
      await end();
      expect(host.signals.at(-1)).toBe("SIGKILL");
    }
    expect(logger.records.filter(({ message }) => message.includes("does not end"))).toHaveLength(2);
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
