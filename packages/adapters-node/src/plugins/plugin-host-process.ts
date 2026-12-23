import type {
  IncomingBinaryStream,
  ManagedProcess,
  MountSource,
  PluginHelloAnswer,
  PluginHostExitReason,
  PluginStoreAccess,
  PluginStoreRequest,
} from "@fdash-app/application";
import { pluginRuntime } from "@fdash-app/contracts";
import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash-app/domain";
import type { PoolTimers } from "../process/worker-pool-options.ts";
import { IncomingStreams } from "./incoming-streams.ts";
import { fromRuntimeError, toRuntimeError } from "./runtime-mapping.ts";
import { RuntimeFailure, type RuntimeOutcome, RuntimePeer, runtimeError } from "./runtime-peer.ts";
import { pumpToStream } from "./stream-bytes.ts";

export type PluginLogLevel = "debug" | "info" | "warn" | "error";

/**
 * Host imports a context serves besides `log`, `kv`, `settings` and `source` (a plan job's sandbox:
 * `files`, `outputs`, `job`). Answers `undefined` for a method it does not serve; acts for the guest
 * call `call`.
 */
export type ExtraImports = (
  method: string,
  params: Readonly<Record<string, unknown>>,
  call: number,
) => Promise<unknown> | undefined;

export interface PluginProcessOptions {
  /** Serves `kv` and `settings`; without it they answer `unsupported`. */
  readonly store?: PluginStoreAccess;
  readonly imports?: ExtraImports;
}

/** What the host announces in `lifecycle.hello` (ADR-0020). */
export interface PluginHostHello {
  readonly hostVersion: string;
  readonly sdkVersions: readonly string[];
  readonly capabilities: readonly string[];
}

/**
 * The core's side of one plugin process: the runtime interface (ADR-0023) over the process link
 * through a {@link RuntimePeer}, the handshake, guest calls with timeouts, and the host imports:
 * `log`; `kv` and `settings` through the plugin store for the caller of the guest call they act
 * for; `source.read` of the mounts opened in this process (served from their `MountSource`, bytes
 * on a binary stream); and what `imports` adds in a job's sandbox. The rest answer `unsupported`.
 * Streams the plugin writes (a `vfs.read` result) are claimed by id. A message that is not the
 * protocol kills the process. Process mechanics only: `ForkPluginHostPool` owns the hosts, a job
 * worker its sandboxes.
 */
export class PluginHostProcess {
  readonly pluginId: string;
  readonly #child: ManagedProcess;
  readonly #peer: RuntimePeer;
  readonly #options: PluginProcessOptions;
  readonly #streams: IncomingStreams;
  /** Mounts opened in this process, by mount id: `source.read` reads through them. */
  readonly #mounts = new Map<number, MountSource>();
  /** Callers of the guest calls still running, by call id; host imports act for them. */
  readonly #callers = new Map<number, UserId>();
  readonly exited: Promise<PluginHostExitReason>;
  #protocolError = false;
  #stopRequested = false;
  #done = false;
  #exitReason: PluginHostExitReason = "stopped";
  #onLog: (level: PluginLogLevel, message: string) => void = () => undefined;

  constructor(
    pluginId: string,
    child: ManagedProcess,
    timers: Pick<PoolTimers, "setTimeout" | "clearTimeout">,
    options: PluginProcessOptions,
  ) {
    this.pluginId = pluginId;
    this.#child = child;
    this.#options = options;
    this.#streams = new IncomingStreams(child, timers);
    this.#peer = new RuntimePeer({
      link: child,
      serves: pluginRuntime.HOST_METHODS,
      calls: pluginRuntime.GUEST_METHODS,
      timers,
      handle: (method, params) => this.#serve(method, params),
      onStream: (call, stream) => this.#streams.announced(call, stream),
      unexpected: (error) => runtimeError("ioError", error instanceof Error ? error.message : "Host failure"),
      onProtocolError: () => {
        this.#protocolError = true;
        this.#child.kill("SIGKILL");
      },
    });
    child.onMessage((message) => this.#peer.receive(message));
    this.exited = new Promise((resolve) => {
      child.onExit(() => {
        this.#done = true;
        const reason: PluginHostExitReason = this.#protocolError
          ? "protocolError"
          : this.#stopRequested
            ? "stopped"
            : "crashed";
        this.#exitReason = reason;
        this.#streams.close();
        this.#mounts.clear();
        this.#peer.close(runtimeError("ioError", `The plugin host ended (${reason})`));
        resolve(reason);
      });
    });
  }
  /** The operating system's id of the process, `undefined` when it did not start. */
  get pid(): number | undefined {
    return this.#child.pid;
  }

  get running(): boolean {
    return !this.#done;
  }

  onLog(listener: (level: PluginLogLevel, message: string) => void): void {
    this.#onLog = listener;
  }

  /** `lifecycle.hello` (loading the plugin included), at most `timeoutMs`. */
  async handshake(
    hello: PluginHostHello,
    timeoutMs: number,
    context: pluginRuntime.RunContext = "host",
  ): Promise<Result<PluginHelloAnswer, DomainError>> {
    const outcome = await exchangeHello(this.#peer, this.pluginId, hello, context, timeoutMs);
    if (outcome.ok) return ok(outcome.value);
    return err(this.#failure(outcome, outcome.error.code === "timeout" ? "timeout" : "loadFailed"));
  }

  /**
   * A guest call that acts for `caller` (`call-info` first) or not (`lifecycle.*`). Fails with
   * `PLUGIN_ERROR`, `details.reason` the runtime error code (`timeout` when no answer came in time).
   */
  async call(
    method: keyof typeof pluginRuntime.GUEST_METHODS,
    params: (id: number) => Readonly<Record<string, unknown>>,
    caller: { readonly userId: string; readonly displayName: string } | undefined,
    timeoutMs: number | undefined,
    streamResult = false,
  ): Promise<Result<unknown, DomainError>> {
    const answer = await this.callWithStream(method, params, caller, timeoutMs, (value) =>
      streamResult ? Number(value) : undefined,
    );
    if (!answer.ok) return answer;
    return streamResult ? ok(answer.value.stream) : ok(answer.value.value);
  }

  /**
   * A guest call whose answer names a stream the plugin opened for it (`streamOf`; `undefined`
   * for none): the stream is claimed before the call's unclaimed streams are dropped. Fails with
   * `protocolError` when a named stream never arrives.
   */
  async callWithStream(
    method: keyof typeof pluginRuntime.GUEST_METHODS,
    params: (id: number) => Readonly<Record<string, unknown>>,
    caller: { readonly userId: string; readonly displayName: string } | undefined,
    timeoutMs: number | undefined,
    streamOf: (value: unknown) => number | undefined,
  ): Promise<Result<{ readonly value: unknown; readonly stream?: IncomingBinaryStream }, DomainError>> {
    if (this.#done) return err(failure(this.pluginId, "The plugin host is not running", "stopped"));
    let callId = 0;
    const started = this.#peer.start(
      method,
      (id) => {
        callId = id;
        if (caller !== undefined) this.#callers.set(id, caller.userId as UserId);
        return params(id);
      },
      timeoutMs,
    );
    const outcome = await started.done;
    this.#callers.delete(callId);
    if (!outcome.ok && outcome.error.code === "timeout") this.#peer.cancel(started.id);
    if (!outcome.ok) {
      this.#streams.callEnded(callId);
      return err(this.#failure(outcome));
    }
    const streamId = streamOf(outcome.value);
    const stream = streamId === undefined ? undefined : await this.#streams.take(streamId);
    this.#streams.callEnded(callId);
    if (streamId === undefined) return ok({ value: outcome.value });
    return stream === undefined
      ? err(failure(this.pluginId, "The plugin's stream did not arrive", "protocolError"))
      : ok({ value: outcome.value, stream });
  }

  /**
   * Claims a stream the plugin opened toward the core during a running call (an operation's
   * output); `undefined` when it does not arrive in time.
   */
  takeStream(id: number): Promise<IncomingBinaryStream | undefined> {
    return this.#streams.take(id);
  }

  /** Whether mount `id` was opened in this process (a restarted process has none). */
  hasMount(id: number): boolean {
    return this.#mounts.has(id);
  }

  /** Serves `source.read` of mount `id` from `source` until {@link forgetMount}. */
  rememberMount(id: number, source: MountSource): void {
    this.#mounts.set(id, source);
  }

  forgetMount(id: number): void {
    this.#mounts.delete(id);
  }

  /** Asks the host to end by closing the link; the caller escalates with `kill` if needed. */
  requestStop(): void {
    this.#stopRequested = true;
    this.#child.close();
  }

  kill(signal: "SIGTERM" | "SIGKILL"): void {
    this.#stopRequested ||= !this.#protocolError;
    this.#child.kill(signal);
  }

  #failure(outcome: Extract<RuntimeOutcome, { ok: false }>, reason?: string): DomainError {
    if (this.#done) return failure(this.pluginId, "The plugin host ended during the call", this.#exitReason);
    const mapped = fromRuntimeError(outcome.error, this.pluginId);
    return reason === undefined ? mapped : { ...mapped, details: { pluginId: this.pluginId, reason } };
  }

  async #serve(method: string, params: Readonly<Record<string, unknown>>): Promise<unknown> {
    if (method === "log.write") {
      this.#onLog(params.level as PluginLogLevel, String(params.message).slice(0, 4_000));
      return undefined;
    }
    if (method === "source.read") return this.#readSource(params);
    const extra = this.#options.imports?.(method, params, Number(params.call));
    if (extra !== undefined) return extra;
    const request = storeRequestOf(method, params);
    const store = this.#options.store;
    if (request === undefined || store === undefined) {
      throw new RuntimeFailure(runtimeError("unsupported", `'${method}' is not available here`));
    }
    const userId = this.#callers.get(Number(params.call));
    if (userId === undefined) {
      throw new RuntimeFailure(runtimeError("invalidInput", "The call this request acts for is not running"));
    }
    const result = await store.handle({ pluginId: this.pluginId, userId }, request);
    if (!result.ok) throw new RuntimeFailure(toRuntimeError(result.error));
    return method === "kv.get" ? (result.value ?? null) : result.value;
  }

  /** `source.read`: a range of an open mount's source file, on a new stream toward the plugin. */
  async #readSource(params: Readonly<Record<string, unknown>>): Promise<number> {
    const source = this.#mounts.get(Number(params.mount));
    if (source === undefined) {
      throw new RuntimeFailure(runtimeError("notFound", "This mount is not open in this process"));
    }
    const data = await source.read(Number(params.offset), Number(params.length));
    if (!data.ok) throw new RuntimeFailure(toRuntimeError(data.error));
    const stream = this.#child.openStream();
    void pumpToStream(data.value, stream, () => this.#done);
    return stream.id;
  }
}

/**
 * `lifecycle.hello` over `peer` (loading the plugin included), at most `timeoutMs`: what fdash
 * announces (ADR-0020) and the plugin's answer. The one handshake exchange of every plugin
 * process: a host, a task's sandbox and an operation sandbox; whether the answer is acceptable is
 * the application's `incompatibility` (M5-5).
 */
export async function exchangeHello(
  peer: RuntimePeer,
  pluginId: string,
  hello: PluginHostHello,
  context: pluginRuntime.RunContext,
  timeoutMs: number,
): Promise<RuntimeOutcome<PluginHelloAnswer>> {
  const outcome = await peer.request(
    "lifecycle.hello",
    {
      hello: {
        hostVersion: hello.hostVersion,
        sdkVersions: [...hello.sdkVersions],
        capabilities: [...hello.capabilities],
        context,
        pluginId,
      },
    },
    timeoutMs,
  );
  if (!outcome.ok) return outcome;
  const reply = outcome.value as pluginRuntime.HelloReply;
  return { ok: true, value: { sdkVersion: reply.sdkVersion, requires: reply.requires, uses: reply.uses } };
}

/** The `kv` and `settings` host imports as plugin store requests; `undefined` for other methods. */
export function storeRequestOf(
  method: string,
  params: Readonly<Record<string, unknown>>,
): PluginStoreRequest | undefined {
  const scope = params.scope as "global" | "user";
  const key = params.key as string;
  switch (method) {
    case "kv.get":
      return { method, scope, key };
    case "kv.set":
      return { method, scope, key, value: params.value };
    case "kv.delete":
      return { method, scope, key };
    case "kv.list":
      return params.prefix === undefined
        ? { method, scope }
        : { method, scope, prefix: params.prefix as string };
    case "settings.get":
      return { method };
    default:
      return undefined;
  }
}

function failure(pluginId: string, message: string, reason: string): DomainError {
  return domainError("PLUGIN_ERROR", message, { pluginId, reason });
}
