import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { PluginProcess } from "../plugin-process.ts";
import { loadWasmPlugin } from "./wasm-plugin.ts";

/** The Rust test plugin (`tooling/wasm-test-plugin`), the twin of the JavaScript test plugin. */
const COMPONENT = join(import.meta.dirname, "../../../../tooling/wasm-test-plugin/plugin.wasm");

type Message = Record<string, unknown> & { id?: number; method?: string; params?: Record<string, unknown> };

/** The core's end of the link, played by the test; it answers host requests with `answer`, undefined for never. */
function link(answer: (message: Message) => unknown) {
  const sent: Message[] = [];
  let deliver: (message: unknown) => void = () => undefined;
  const transport = {
    send: (message: unknown) => {
      const copy = JSON.parse(JSON.stringify(message)) as Message;
      sent.push(copy);
      if (copy.method !== undefined && copy.id !== undefined) {
        const result = answer(copy);
        if (result === undefined) return true;
        queueMicrotask(() =>
          deliver(
            result instanceof Error
              ? {
                  jsonrpc: "2.0",
                  id: copy.id,
                  error: {
                    code: -32000,
                    message: result.message,
                    data: { code: "notFound", message: result.message },
                  },
                }
              : { jsonrpc: "2.0", id: copy.id, result },
          ),
        );
      }
      return true;
    },
    onMessage: (listener: (message: unknown) => void) => {
      deliver = listener;
    },
    openStream: () => {
      throw new Error("no streams in this test");
    },
    onStream: () => undefined,
  };
  return { sent, transport, deliver: (message: unknown) => deliver(message) };
}

const caller = { userId: "owner", displayName: "Owner" };
const hello = {
  hostVersion: "test",
  sdkVersions: ["0.4.0"],
  capabilities: ["commands", "kv.user"],
  context: "host",
  pluginId: "wasm",
};
const request = (id: number, method: string, params: unknown) => ({ jsonrpc: "2.0", id, method, params });
const invoke = (id: number, command: string, extra: Record<string, unknown> = {}) =>
  request(id, "commands.invoke", {
    call: { id, caller },
    request: { commandId: `wasm.${command}`, selection: [], layout: "dual", pointer: "fine", ...extra },
  });
const path = (rootId: string, ...names: string[]) => ({
  rootId,
  mounts: [],
  segments: names.map((val) => ({ tag: "text", val })),
});

let component: Uint8Array;
beforeAll(async () => {
  component = await readFile(COMPONENT);
});

/** A plugin process serving the Wasm test plugin; kv is a map the test's core keeps. */
function start() {
  const store = new Map<string, unknown>();
  const traps: Error[] = [];
  const peer = link((message) => {
    const params = message.params ?? {};
    if (message.method === "kv.get") return store.get(String(params.key)) ?? null;
    if (message.method === "kv.set") {
      store.set(String(params.key), params.value);
      return null;
    }
    if (message.method === "files.stat") return new Error("No such root");
    if (message.method === "job.ask") return undefined;
    return null;
  });
  let exits = 0;
  new PluginProcess({
    link: peer.transport,
    pluginId: "wasm",
    load: () => loadWasmPlugin(component, { onTrap: (error) => traps.push(error) }),
    exit: () => {
      exits += 1;
    },
    timers: {
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
  });
  const answer = async (message: { id: number }) => {
    peer.deliver(message);
    const until = Date.now() + 10_000;
    for (;;) {
      const found = peer.sent.find((sent) => sent.id === message.id && sent.method === undefined);
      if (found !== undefined) return found;
      if (Date.now() > until) throw new Error(`no answer to ${message.id}`);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  };
  return { peer, answer, store, traps, exits: () => exits };
}

describe("WebAssembly plugins (ADR-0037)", { timeout: 20_000 }, () => {
  it("answer the handshake and commands in the JSON form of the runtime interface", async () => {
    const { answer } = start();
    expect(await answer(request(1, "lifecycle.hello", { hello }))).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { sdkVersion: "0.1.0", requires: [], uses: [] },
    });
    expect((await answer(invoke(2, "echo", { selection: [path("media", "a")] }))).result).toEqual({
      tag: "showMessage",
      val: { level: "info", text: "selected 1" },
    });
    expect((await answer(invoke(3, "plan", { cwd: path("media", "docs") }))).result).toEqual({
      tag: "submitPlan",
      val: {
        title: "Create from-plugin",
        operations: [{ tag: "mkdir", val: { path: path("media", "docs", "from-plugin") } }],
        conflictPolicy: "skip",
      },
    });
    expect((await answer(invoke(4, "task-hash", { selection: [path("media", "a")] }))).result).toEqual({
      tag: "startTask",
      val: { taskId: "hash", input: { selection: [path("media", "a")] }, label: "Test hash" },
    });
  });

  it("call host imports and get their results and failures back", async () => {
    const { answer, store } = start();
    await answer(request(1, "lifecycle.hello", { hello }));
    const run = (id: number, taskId: string) =>
      answer(
        request(id, "tasks.run", { call: { id, caller }, request: { taskId, input: { selection: [] } } }),
      );
    // Two calls at once: each waits on the core's kv.
    const [first, second] = await Promise.all([run(2, "kv"), run(3, "kv")]);
    const rows = [first, second].map((done) => (done.result as { report: { rows: unknown } }).report.rows);
    expect(rows).toEqual([[{ runs: 1 }], [{ runs: 2 }]]);
    expect(store.get("runs")).toBe(2);
    expect((await run(4, "escape")).error).toMatchObject({
      data: { code: "notFound", message: "No such root" },
    });
  });

  it("serve other calls while one waits for its answer", async () => {
    const { peer, answer } = start();
    await answer(request(1, "lifecycle.hello", { hello }));
    const call = { id: 2, caller };
    peer.deliver(request(2, "tasks.run", { call, request: { taskId: "ask", input: { selection: [] } } }));
    await expect.poll(() => peer.sent.some((message) => message.method === "job.ask")).toBe(true);
    expect((await answer(invoke(3, "echo"))).result).toMatchObject({ tag: "showMessage" });
    expect(peer.sent.some((message) => message.id === 2 && message.method === undefined)).toBe(false);
  });

  it("answer their errors as plugin errors and unknown interfaces as unsupported", async () => {
    const { answer } = start();
    await answer(request(1, "lifecycle.hello", { hello }));
    expect((await answer(invoke(2, "nope"))).error).toMatchObject({
      data: { code: "notFound", message: "unknown command nope" },
    });
    const listed = await answer(request(3, "vfs.listDir", { call: { id: 3, caller }, mount: 1, path: [] }));
    expect(listed.error).toMatchObject({ data: { code: "unsupported" } });
  });

  it("report a trap, which ends the plugin process", async () => {
    const { answer, traps } = start();
    await answer(request(1, "lifecycle.hello", { hello }));
    const crashed = await answer(invoke(2, "crash"));
    expect(crashed.error).toMatchObject({ data: { code: "pluginError" } });
    expect(traps).toHaveLength(1);
    expect(traps[0]?.message).toMatch(/unreachable/);
  });

  it("refuse a file that is not a component", async () => {
    await expect(
      loadWasmPlugin(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), { onTrap: () => undefined }),
    ).rejects.toThrow(/not a valid WebAssembly component/);
  });
});
