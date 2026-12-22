import { RuntimePeer, runtimeError } from "@fdash-app/adapters-node";
import type { ManagedProcess, ProcessSpec } from "@fdash-app/application";
import { pluginRuntime } from "@fdash-app/contracts";

export type PluginHandler = (
  method: string,
  params: Readonly<Record<string, unknown>>,
  host: RuntimePeer,
) => unknown;

export const timers = {
  setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * A sandbox process played in memory by a scripted plugin on the other end of the link; it answers
 * `lifecycle.hello` with `helloReply`.
 */
export function scriptedSandbox(
  plugin: PluginHandler,
  helloReply: pluginRuntime.HelloReply = { sdkVersion: "0.1.0", requires: ["tasks"], uses: [] },
) {
  const exitListeners: ((code: number | null, signal: string | null) => void)[] = [];
  let toWorker: (message: unknown) => void = () => undefined;
  let exited = false;
  const signals: string[] = [];
  const streams = new Map<number, Promise<string>>();
  let nextStream = 0;
  const exit = (code: number | null, signal: string | null) => {
    if (exited) return;
    exited = true;
    for (const listener of exitListeners) listener(code, signal);
  };
  const pluginPeer: RuntimePeer = new RuntimePeer({
    link: {
      send: (message) => {
        if (exited) return false;
        queueMicrotask(() => toWorker(JSON.parse(JSON.stringify(message))));
        return true;
      },
    },
    serves: pluginRuntime.GUEST_METHODS,
    calls: pluginRuntime.HOST_METHODS,
    timers,
    handle: (method, params) =>
      method === "lifecycle.hello" ? helloReply : plugin(method, params, pluginPeer),
    unexpected: (error) => runtimeError("pluginError", String(error)),
    onProtocolError: () => undefined,
  });
  const child: ManagedProcess = {
    pid: 42,
    send: (message) => {
      if (exited) return false;
      queueMicrotask(() => pluginPeer.receive(JSON.parse(JSON.stringify(message))));
      return true;
    },
    onMessage: (listener) => {
      toWorker = listener;
    },
    onConnect: () => undefined,
    onDisconnect: () => undefined,
    // Streams toward the plugin (an HTTP body): recorded, readable through `streams`.
    openStream: () => {
      nextStream += 1;
      const id = nextStream;
      const chunks: Uint8Array[] = [];
      let done: (text: string) => void = () => undefined;
      streams.set(id, new Promise<string>((resolve) => (done = resolve)));
      return {
        id,
        write: async (chunk: Uint8Array) => void chunks.push(chunk),
        end: async () => done(Buffer.concat(chunks).toString("utf8")),
        abort: () => done("<aborted>"),
      };
    },
    onStream: () => undefined,
    // A well-behaved sandbox ends with its link.
    close: () => queueMicrotask(() => exit(0, null)),
    onExit: (listener) => void exitListeners.push(listener),
    kill: (signal) => {
      signals.push(signal);
      exit(null, signal);
    },
  };
  const specs: ProcessSpec[] = [];
  return {
    spawn: (spec: ProcessSpec) => {
      specs.push(spec);
      return child;
    },
    specs,
    streams,
    signals,
    crash: () => exit(1, null),
  };
}
