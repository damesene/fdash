import { describe, expect, it } from "vitest";
import { PluginProcess } from "./plugin-process.ts";

/** The core's end of the link, played by the test. */
function link() {
  const sent: Record<string, unknown>[] = [];
  let deliver: (message: unknown) => void = () => undefined;
  return {
    sent,
    transport: {
      send: (message: unknown) => {
        sent.push(JSON.parse(JSON.stringify(message)) as Record<string, unknown>);
        return true;
      },
      onMessage: (listener: (message: unknown) => void) => {
        deliver = listener;
      },
      openStream: () => {
        throw new Error("no streams in this test");
      },
      onStream: () => undefined,
    },
    deliver: (message: unknown) => deliver(message),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const caller = { userId: "owner", displayName: "Owner" };
const hello = (pluginId = "echo") => ({
  hostVersion: "test",
  apiVersions: ["0.1.0"],
  capabilities: ["commands", "kv.user"],
  context: "host",
  pluginId,
});
const request = (id: number, method: string, params: unknown) => ({ jsonrpc: "2.0", id, method, params });
const invoke = (id: number, commandId: string) =>
  request(id, "commands.invoke", {
    call: { id, caller },
    request: { commandId, selection: [], layout: "dual", pointer: "fine" },
  });

/** A plugin module whose commands use the host imports. */
const echoPlugin = {
  create: (host: { kv: { get: (...args: unknown[]) => Promise<unknown> } }) => ({
    lifecycle: { hello: () => ({ apiVersion: "0.1.0", requires: ["commands"], uses: ["kv.user"] }) },
    commands: {
      invoke: async (call: { id: number }, req: { commandId: string }) => {
        if (req.commandId === "throw") throw Object.assign(new Error("Nope"), { code: "notFound" });
        if (req.commandId === "kv") {
          const value = await host.kv.get(call.id, "user", "k");
          return { tag: "showMessage", val: { level: "info", text: String(value) } };
        }
        return { tag: "showMessage", val: { level: "info", text: req.commandId } };
      },
    },
  }),
};

function start(exported: unknown) {
  const peer = link();
  let exits = 0;
  new PluginProcess({
    link: peer.transport,
    pluginId: "echo",
    load: async () => (exported instanceof Error ? Promise.reject(exported) : exported),
    exit: () => {
      exits += 1;
    },
    timers: {
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
  });
  return { peer, exits: () => exits };
}

describe("PluginProcess", () => {
  it("loads the plugin on hello, answers its handshake and runs its exports", async () => {
    const { peer } = start(echoPlugin);
    peer.deliver(request(1, "lifecycle.hello", { hello: hello() }));
    await flush();
    expect(peer.sent.at(-1)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { apiVersion: "0.1.0", requires: ["commands"], uses: ["kv.user"] },
    });
    peer.deliver(invoke(2, "ping"));
    await flush();
    expect(peer.sent.at(-1)).toEqual({
      jsonrpc: "2.0",
      id: 2,
      result: { tag: "showMessage", val: { level: "info", text: "ping" } },
    });
  });

  it("gives plugin code host imports as requests to the core", async () => {
    const { peer } = start(echoPlugin);
    peer.deliver(request(1, "lifecycle.hello", { hello: hello() }));
    await flush();
    peer.deliver(invoke(2, "kv"));
    await flush();
    const asked = peer.sent.at(-1);
    expect(asked).toMatchObject({ method: "kv.get", params: { call: 2, scope: "user", key: "k" } });
    peer.deliver({ jsonrpc: "2.0", id: asked?.id, result: "stored" });
    await flush();
    expect(peer.sent.at(-1)).toMatchObject({ id: 2, result: { val: { text: "stored" } } });
  });

  it("answers failures as plugin errors and keeps running", async () => {
    const { peer, exits } = start(echoPlugin);
    peer.deliver(invoke(1, "early"));
    await flush();
    expect(peer.sent.at(-1)).toMatchObject({ id: 1, error: { data: { code: "pluginError" } } });
    peer.deliver(request(2, "lifecycle.hello", { hello: hello("other") }));
    await flush();
    expect(peer.sent.at(-1)).toMatchObject({ id: 2, error: { data: { code: "invalidInput" } } });
    peer.deliver(request(3, "lifecycle.hello", { hello: hello() }));
    await flush();
    peer.deliver(invoke(4, "throw"));
    await flush();
    expect(peer.sent.at(-1)).toMatchObject({ id: 4, error: { data: { code: "notFound", message: "Nope" } } });
    peer.deliver(
      request(5, "tasks.run", {
        call: { id: 5, caller },
        request: { taskId: "t", input: null, selection: [] },
      }),
    );
    await flush();
    expect(peer.sent.at(-1)).toMatchObject({ id: 5, error: { data: { code: "unsupported" } } });
    expect(exits()).toBe(0);
  });

  it("refuses a module that is not a plugin and a failing server entry", async () => {
    for (const exported of [{ hello: 1 }, new Error("syntax error")]) {
      const { peer } = start(exported);
      peer.deliver(request(1, "lifecycle.hello", { hello: hello() }));
      await flush();
      expect(peer.sent.at(-1)).toMatchObject({ id: 1, error: { data: { code: "pluginError" } } });
    }
  });

  it("ends the process on a message that is not the protocol", () => {
    const { peer, exits } = start(echoPlugin);
    peer.deliver("garbage");
    expect(exits()).toBe(1);
  });
});
