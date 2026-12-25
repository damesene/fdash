import { PLUGIN_RPC_ERRORS, pluginRuntime } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { type IncomingCall, RuntimeFailure, RuntimePeer, runtimeError } from "./runtime-peer.ts";

const timers = {
  setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const caller = { userId: "owner", displayName: "Owner" };
const hello = { hostVersion: "t", apiVersions: ["0.1.0"], capabilities: [], context: "host", pluginId: "p" };

type Handler = (method: string, params: Readonly<Record<string, unknown>>, call: IncomingCall) => unknown;

/** A core peer and a plugin peer joined by a link that copies messages as JSON. */
function pair(plugin: Handler, core: Handler = () => null) {
  const toCore: unknown[] = [];
  const toPlugin: unknown[] = [];
  const errors: string[] = [];
  const corePeer: RuntimePeer = new RuntimePeer({
    link: {
      send: (message) => {
        toPlugin.push(message);
        queueMicrotask(() => pluginPeer.receive(copy(message)));
        return true;
      },
    },
    serves: pluginRuntime.HOST_METHODS,
    calls: pluginRuntime.GUEST_METHODS,
    timers,
    handle: core,
    unexpected: () => runtimeError("pluginError", "unexpected"),
    onProtocolError: (reason) => errors.push(`core: ${reason}`),
  });
  const pluginPeer: RuntimePeer = new RuntimePeer({
    link: {
      send: (message) => {
        toCore.push(message);
        queueMicrotask(() => corePeer.receive(copy(message)));
        return true;
      },
    },
    serves: pluginRuntime.GUEST_METHODS,
    calls: pluginRuntime.HOST_METHODS,
    timers,
    handle: plugin,
    unexpected: (error) => runtimeError("pluginError", String(error)),
    onProtocolError: (reason) => errors.push(`plugin: ${reason}`),
  });
  return { corePeer, pluginPeer, toCore, toPlugin, errors };
}
const copy = (message: unknown) => JSON.parse(JSON.stringify(message)) as unknown;

describe("RuntimePeer", () => {
  it("carries a request and its validated result", async () => {
    const { corePeer } = pair(() => ({ apiVersion: "0.1.0", requires: ["commands"], uses: [] }));
    expect(await corePeer.request("lifecycle.hello", { hello })).toEqual({
      ok: true,
      value: { apiVersion: "0.1.0", requires: ["commands"], uses: [] },
    });
  });

  it("answers invalid parameters and unknown methods with errors, keeping the link", async () => {
    let calls = 0;
    const { corePeer, errors } = pair(() => {
      calls += 1;
      return null;
    });
    const invalid = await corePeer.request("lifecycle.hello", { hello: { nope: 1 } });
    expect(invalid).toMatchObject({ ok: false, error: { code: "pluginError" } });
    const unknown = await corePeer.request("nothing.here", {});
    expect(unknown.ok).toBe(false);
    expect(calls).toBe(0);
    expect(errors).toEqual([]);
  });

  it("fails a call whose result does not match the method", async () => {
    const { corePeer } = pair(() => ({ apiVersion: 5 }));
    const outcome = await corePeer.request("lifecycle.hello", { hello });
    expect(outcome).toEqual({
      ok: false,
      error: { code: "pluginError", message: "Invalid result of 'lifecycle.hello'" },
    });
  });

  it("carries a plugin-error with its code and details", async () => {
    const { corePeer } = pair(() => {
      throw new RuntimeFailure({ code: "notFound", message: "No such thing", details: { a: 1 } });
    });
    const outcome = await corePeer.request("lifecycle.hello", { hello });
    expect(outcome).toEqual({
      ok: false,
      error: { code: "notFound", message: "No such thing", details: { a: 1 } },
    });
  });

  it("takes a code it does not know as an I/O error", async () => {
    const { corePeer } = pair(() => {
      throw new RuntimeFailure({ code: "melted" as "ioError", message: "The disk melted" });
    });
    const outcome = await corePeer.request("lifecycle.hello", { hello });
    expect(outcome).toEqual({ ok: false, error: { code: "ioError", message: "The disk melted" } });
  });

  it("aborts an incoming call on $/cancel and answers it as cancelled", async () => {
    let aborted = false;
    const { corePeer } = pair(
      (_method, _params, call) =>
        new Promise((_resolve, reject) => {
          call.signal.onAbort(() => {
            aborted = true;
            reject(new RuntimeFailure(runtimeError("cancelled", "Stopped")));
          });
        }),
    );
    const started = corePeer.start("tasks.run", (id) => ({
      call: { id, caller },
      request: { taskId: "t", input: null, selection: [], cwd: undefined },
    }));
    await flush();
    corePeer.cancel(started.id);
    expect(await started.done).toEqual({ ok: false, error: { code: "cancelled", message: "Stopped" } });
    expect(aborted).toBe(true);
  });

  it("times out an unanswered call and fails pending calls when closed", async () => {
    const { corePeer } = pair(() => new Promise(() => undefined));
    expect(await corePeer.request("lifecycle.hello", { hello }, 10)).toMatchObject({
      ok: false,
      error: { code: "timeout" },
    });
    const pending = corePeer.request("lifecycle.hello", { hello });
    await flush();
    corePeer.close(runtimeError("ioError", "gone"));
    expect(await pending).toEqual({ ok: false, error: { code: "ioError", message: "gone" } });
    expect(await corePeer.request("lifecycle.hello", { hello })).toMatchObject({
      ok: false,
      error: { code: "ioError" },
    });
  });

  it("delivers notifications without an answer and refuses a request to a notification method", async () => {
    const seen: unknown[] = [];
    const { pluginPeer, toPlugin } = pair(
      () => null,
      (method, params) => seen.push([method, params]),
    );
    pluginPeer.notify("log.write", { level: "info", message: "hi", fields: undefined });
    const wrong = await pluginPeer.request("log.write", { level: "info", message: "hi" });
    expect(seen).toEqual([["log.write", { level: "info", message: "hi" }]]);
    expect(wrong.ok).toBe(false);
    expect(
      toPlugin.filter(
        (message) =>
          (message as { error?: { code: number } }).error?.code === PLUGIN_RPC_ERRORS.invalidRequest,
      ),
    ).toHaveLength(1);
  });

  it("reports a message that is not an envelope as a protocol error", () => {
    const { corePeer, errors } = pair(() => null);
    corePeer.receive({ hello: "world" });
    expect(errors).toEqual(["core: A message is not a JSON-RPC envelope"]);
  });
});
