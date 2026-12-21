import { describe, expect, it } from "vitest";
import { HostSession } from "./host-session.ts";

/** The core's end of the link, played by the test. */
function link() {
  const sent: unknown[] = [];
  let deliver: (message: unknown) => void = () => undefined;
  let closed = false;
  return {
    sent,
    get closed() {
      return closed;
    },
    transport: {
      send: (message: unknown) => {
        sent.push(JSON.parse(JSON.stringify(message)) as unknown);
        return true;
      },
      onMessage: (listener: (message: unknown) => void) => {
        deliver = listener;
      },
      close: () => {
        closed = true;
      },
    },
    deliver: (message: unknown) => deliver(message),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const hello = { type: "hello", hostVersion: "test", sdkVersions: ["0.1.0"], capabilities: [] };
const caller = { userId: "owner", displayName: "Owner" };
const request = (id: number, method: string, args?: unknown) => ({
  jsonrpc: "2.0",
  id,
  method,
  params: { pluginId: "echo", caller, ...(args === undefined ? {} : { args }) },
});

function start(exported: unknown) {
  const peer = link();
  let exits = 0;
  new HostSession({
    transport: peer.transport,
    pluginId: "echo",
    load: async () => (exported instanceof Error ? Promise.reject(exported) : exported),
    exit: () => {
      exits += 1;
    },
  });
  return { peer, exits: () => exits };
}

describe("plugin host session", () => {
  it("answers hello with the plugin's handshake and runs its calls", async () => {
    const calls: string[] = [];
    const { peer } = start({
      sdkVersion: "0.1.0",
      requires: ["commands"],
      activate: () => void calls.push("activate"),
      methods: { ping: (args: { n: number }) => ({ pong: args.n + 1 }), date: () => ({ at: new Date(0) }) },
    });
    peer.deliver(hello);
    await flush();
    peer.deliver(request(1, "activate"));
    peer.deliver(request(2, "ping", { n: 1 }));
    peer.deliver(request(3, "date"));
    peer.deliver(request(4, "missing"));
    await flush();
    // Calls run concurrently; answers come in the order they finish.
    const byId = (message: unknown) => (message as { id?: number }).id ?? 0;
    expect([...peer.sent].sort((a, b) => byId(a) - byId(b))).toEqual([
      { type: "helloReply", sdkVersion: "0.1.0", requires: ["commands"], uses: [] },
      { jsonrpc: "2.0", id: 1, result: null },
      { jsonrpc: "2.0", id: 2, result: { pong: 2 } },
      { jsonrpc: "2.0", id: 3, result: { at: "1970-01-01T00:00:00.000Z" } },
      { jsonrpc: "2.0", id: 4, error: { code: -32601, message: "The plugin has no method 'missing'" } },
    ]);
    expect(calls).toEqual(["activate"]);
  });

  it("reports a thrown error as a failed call and keeps serving", async () => {
    const { peer } = start({
      sdkVersion: "0.1.0",
      methods: {
        boom: () => {
          throw new Error("bad input");
        },
        ok: () => 1,
      },
    });
    peer.deliver(hello);
    await flush();
    peer.deliver(request(1, "boom"));
    peer.deliver(request(2, "ok"));
    await flush();
    expect(peer.sent.slice(1)).toEqual([
      { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "bad input" } },
      { jsonrpc: "2.0", id: 2, result: 1 },
    ]);
  });

  it("answers loadFailed and closes the link when the plugin cannot be loaded", async () => {
    for (const exported of [
      new Error("SyntaxError in server.js"),
      undefined,
      { requires: [] },
      { sdkVersion: "0.1.0", requires: [1] },
    ]) {
      const { peer, exits } = start(exported);
      peer.deliver(hello);
      await flush();
      expect(peer.sent[0]).toMatchObject({ type: "loadFailed" });
      expect(peer.closed).toBe(true);
      expect(exits()).toBe(0);
    }
  });

  it("refuses calls for another plugin and exits on an invalid message", async () => {
    const { peer, exits } = start({ sdkVersion: "0.1.0" });
    peer.deliver(hello);
    await flush();
    peer.deliver({ ...request(1, "activate"), params: { pluginId: "other", caller } });
    await flush();
    expect(peer.sent[1]).toEqual({
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32602, message: "Invalid call parameters" },
    });
    peer.deliver({ type: "nonsense" });
    await flush();
    expect(exits()).toBe(1);
  });
});
