import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForkProcessLauncher, SYSTEM_POOL_TIMERS } from "../../../packages/adapters-node/src/index.ts";
import {
  type IncomingStreams as Arriving,
  IncomingStreams,
} from "../../../packages/adapters-node/src/plugins/incoming-streams.ts";
import {
  positionalArgs,
  RuntimeFailure,
  RuntimePeer,
  runtimeError,
} from "../../../packages/adapters-node/src/plugins/runtime-peer.ts";
import type { ManagedProcess, OutgoingBinaryStream } from "../../../packages/application/src/index.ts";
import { type PluginModule, pluginRuntime } from "../../../packages/contracts/src/index.ts";

/**
 * A component in the trial's plugin process (`../host`, wasmtime) as a `PluginModule`, so that the
 * tests of a JavaScript plugin run against it: they call its exports, which go over the real link,
 * and its imports come back to their host.
 */

type Functions = Record<string, Record<string, (...args: unknown[]) => unknown> | undefined>;
type Host = Parameters<PluginModule["create"]>[0];

const EXECUTABLE = fileURLToPath(
  new URL(
    `../../../.test-tmp/plugin-zip/target-host/release/fdash-wasm-host-trial${process.platform === "win32" ? ".exe" : ""}`,
    import.meta.url,
  ),
);
const PIECE = 1 << 20;
const running = new Set<ManagedProcess>();

/** Ends the processes of every plugin created so far. */
export function endProcesses(): void {
  for (const child of running) child.kill("SIGKILL");
  running.clear();
}

/** With `megabytes` the component gets no more memory than that; it is a setting beside the executable. */
export function processPlugin(component: string, megabytes?: number): PluginModule {
  const executable = megabytes === undefined ? EXECUTABLE : limited(megabytes);
  return { create: (host) => start(executable, component, host) };
}

function limited(megabytes: number): string {
  const folder = join(dirname(EXECUTABLE), `memory-${megabytes}`);
  mkdirSync(folder, { recursive: true });
  const executable = join(folder, basename(EXECUTABLE));
  copyFileSync(EXECUTABLE, executable);
  writeFileSync(join(folder, "fdash-wasm-host.conf"), `memory-megabytes=${megabytes}\n`);
  return executable;
}

function start(executable: string, component: string, host: Host): ReturnType<PluginModule["create"]> {
  const child = new ForkProcessLauncher().spawn({
    entry: executable,
    args: [
      "--fdash-plugin=test",
      `--plugin-dir=${dirname(component)}`,
      `--plugin-entry=${basename(component)}`,
    ],
    env: {},
  });
  running.add(child);
  const streams = new IncomingStreams(child, SYSTEM_POOL_TIMERS);
  const peer = new RuntimePeer({
    link: child,
    serves: pluginRuntime.HOST_METHODS,
    calls: pluginRuntime.GUEST_METHODS,
    timers: SYSTEM_POOL_TIMERS,
    handle: (method, params) => serve(host, child, streams, method, params),
    unexpected: (error) => {
      const { code, message } = error as Error & { code?: pluginRuntime.ErrorCode };
      return runtimeError(code ?? "pluginError", message);
    },
    onStream: (call, stream) => streams.announced(call, stream),
    onProtocolError: (reason) => {
      throw new Error(reason);
    },
  });
  child.onMessage((message) => peer.receive(message));
  child.onExit(() => {
    streams.close();
    peer.close(runtimeError("pluginError", "The plugin process has ended"));
  });

  const call = async (name: string, method: pluginRuntime.RuntimeMethod, args: readonly unknown[]) => {
    const outcome = await peer.request(name, (id) => {
      const named = method.params.map((param, at) => [param, args[at]] as const);
      // The core numbers a call by its request.
      return Object.fromEntries(
        named.map(([param, arg]) => [param, param === "call" ? { ...Object(arg), id } : arg]),
      );
    });
    if (!outcome.ok) throw Object.assign(new Error(outcome.error.message), outcome.error);
    if (name === "vfs.read") return receive(host, streams, outcome.value as number);
    if (name !== "renditions.render") return outcome.value;
    const rendition = outcome.value as pluginRuntime.Rendition;
    return { ...rendition, bytes: await receive(host, streams, rendition.bytes) };
  };
  const hello = call("lifecycle.hello", pluginRuntime.GUEST_METHODS["lifecycle.hello"], [
    { hostVersion: "test", sdkVersions: ["0.5.0"], capabilities: [], context: "host", pluginId: "test" },
  ]);
  hello.catch(() => undefined);

  const exports: Functions = {};
  for (const [name, method] of Object.entries<pluginRuntime.RuntimeMethod>(pluginRuntime.GUEST_METHODS)) {
    const functions = exports[method.interface] ?? {};
    functions[method.func] = async (...args) => {
      await hello;
      return call(name, method, args);
    };
    exports[method.interface] = functions;
  }
  return exports as unknown as ReturnType<PluginModule["create"]>;
}

/** Runs an import with the test's host; streams change their number on the way. */
async function serve(
  host: Host,
  child: ManagedProcess,
  streams: Arriving,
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
  const outgoing = child.openStream();
  void send(host, result as number, outgoing);
  return outgoing.id;
}

/** Bytes of the plugin, into a stream of the test's host. They arrive with the first of them, not before. */
async function receive(host: Host, streams: Arriving, id: number): Promise<number> {
  const stream = await host.bytes.open(0);
  void (async () => {
    try {
      const incoming = await streams.take(id);
      if (incoming === undefined) throw new Error("the stream never came");
      for await (const chunk of incoming) await host.bytes.write(stream, chunk);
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
