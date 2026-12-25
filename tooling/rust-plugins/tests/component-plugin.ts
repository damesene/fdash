import {
  PLUGIN_CAPABILITIES,
  PLUGIN_RPC_COMPILED,
  PLUGIN_SDK_VERSIONS,
  type PluginModule,
  pluginRuntime,
} from "@fdash-app/contracts";
import type { FramedTransport } from "../../../apps/plugin-host/src/link/framed-transport.ts";
import type { OutgoingBinaryStream } from "../../../apps/plugin-host/src/link/message-transport.ts";
import {
  positionalArgs,
  RuntimeFailure,
  RuntimePeer,
  runtimeError,
} from "../../../apps/plugin-host/src/runtime-peer.ts";
import { claimedStreams } from "./claimed-streams.ts";
import { compiledPlugin } from "./compiled-plugin.ts";
import { startServerProcess } from "./server-process.ts";

/**
 * A built-in plugin in Rust as a `PluginModule`, so tests written for a plugin in JavaScript run against it: they call its
 * exports, which go over the real link to the core's executable, and its imports come back to their host.
 */

type Functions = Record<string, Record<string, (...args: unknown[]) => unknown> | undefined>;
type Host = Parameters<PluginModule["create"]>[0];
type Runtime = Parameters<PluginModule["create"]>[1];
type Context = pluginRuntime.HostHello["context"];
type Streams = ReturnType<typeof claimedStreams>;

const PIECE = 1 << 20;
const DEFAULT_MEGABYTES = 512;
const TIMERS = {
  setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** `megabytes`: the most memory it gets (`plugins.maxWasmMegabytes`). `context`: what it is started for. `hostVersion`: the build of fdash. */
export function componentPlugin(
  id: string,
  megabytes = DEFAULT_MEGABYTES,
  context: Context = "host",
  hostVersion = "test",
): PluginModule {
  return { create: (host, runtime) => start(id, megabytes, { context, hostVersion }, host, runtime) };
}

function start(
  id: string,
  megabytes: number,
  about: Pick<pluginRuntime.HostHello, "context" | "hostVersion">,
  host: Host,
  runtime: Partial<Runtime>,
): ReturnType<PluginModule["create"]> {
  const { link, ended } = startServerProcess([
    `--fdash-plugin=${id}`,
    "--plugin-dir=unused",
    "--plugin-entry=dist/server.wasm",
    `--wasm-memory-megabytes=${megabytes}`,
  ]);
  const streams = claimedStreams(link);
  const peer = new RuntimePeer({
    link,
    serves: pluginRuntime.HOST_METHODS,
    calls: pluginRuntime.GUEST_METHODS,
    timers: TIMERS,
    handle: (method, params) => serve(host, link, streams, method, params),
    unexpected: (error) => {
      const { code, message } = error as Error & { code?: pluginRuntime.ErrorCode };
      return runtimeError(code ?? "pluginError", message);
    },
    onProtocolError: (reason) => {
      throw new Error(reason);
    },
  });
  link.onMessage((message) => peer.receive(message));
  void ended.then(() => peer.close(runtimeError("pluginError", "The plugin process has ended")));

  const call = async (name: string, method: pluginRuntime.RuntimeMethod, args: readonly unknown[]) => {
    const { id, done } = peer.start(name, (request) => {
      const named = method.params.map((param, at) => [param, args[at]] as const);
      // The core numbers a call by its request.
      return Object.fromEntries(
        named.map(([param, arg]) => [param, param === "call" ? { ...Object(arg), id: request } : arg]),
      );
    });
    // The signal a plugin in JavaScript gets for the call; a component is told over the link.
    const own = args[method.params.indexOf("call")] as pluginRuntime.CallInfo | undefined;
    if (own !== undefined) runtime.signal?.(own.id).onAbort(() => peer.cancel(id));
    const outcome = await done;
    if (!outcome.ok) throw Object.assign(new Error(outcome.error.message), outcome.error);
    if (name === "vfs.read") return receive(host, streams, outcome.value as number);
    if (name !== "renditions.render") return outcome.value;
    const rendition = outcome.value as pluginRuntime.Rendition;
    return { ...rendition, bytes: await receive(host, streams, rendition.bytes) };
  };
  const hello = compiledPlugin(id).then((compiled) => {
    link.send({ jsonrpc: "2.0", method: PLUGIN_RPC_COMPILED, params: compiled });
    return call("lifecycle.hello", pluginRuntime.GUEST_METHODS["lifecycle.hello"], [
      {
        ...about,
        sdkVersions: [...PLUGIN_SDK_VERSIONS],
        capabilities: [...PLUGIN_CAPABILITIES],
        pluginId: id,
      },
    ]);
  });
  hello.catch(() => undefined);

  const exports: Functions = {};
  for (const [name, method] of Object.entries<pluginRuntime.RuntimeMethod>(pluginRuntime.GUEST_METHODS)) {
    const functions = exports[method.interface] ?? {};
    functions[method.func] = async (...args) => {
      const reply = await hello;
      return name === "lifecycle.hello" ? reply : call(name, method, args);
    };
    exports[method.interface] = functions;
  }
  return exports as unknown as ReturnType<PluginModule["create"]>;
}

/** Runs an import with the test's host; streams change their number on the way. */
async function serve(
  host: Host,
  link: FramedTransport,
  streams: Streams,
  name: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const method = (pluginRuntime.HOST_METHODS as Readonly<Record<string, pluginRuntime.RuntimeMethod>>)[name];
  const target = method && (host as unknown as Functions)[method.interface];
  const run = method && target?.[method.func];
  if (method === undefined || run === undefined)
    throw new RuntimeFailure(runtimeError("unsupported", `'${name}' is not available here`));
  if (name === "outputs.begin") {
    const stream = await receive(host, streams, params.stream as number);
    return run.apply(target, positionalArgs(method, { ...params, stream }));
  }
  const result = await run.apply(target, positionalArgs(method, params));
  if (name !== "source.read" && name !== "files.read") return result;
  const outgoing = link.openStream();
  void send(host, result as number, outgoing);
  return outgoing.id;
}

/** Bytes of the plugin, into a stream of the test's host. They arrive with the first of them, not before. */
async function receive(host: Host, streams: Streams, id: number): Promise<number> {
  const stream = await host.bytes.open(0);
  void (async () => {
    try {
      for await (const chunk of await streams.take(id)) await host.bytes.write(stream, chunk);
      await host.bytes.finish(stream);
    } catch {
      host.bytes.abort(stream);
    }
  })();
  return stream;
}

async function send(host: Host, stream: number, outgoing: OutgoingBinaryStream): Promise<void> {
  try {
    for (;;) {
      const chunk = await host.bytes.read(stream, PIECE);
      if (chunk.length === 0) break;
      await outgoing.write(chunk);
    }
    await outgoing.end();
  } catch {
    outgoing.abort();
  }
}
