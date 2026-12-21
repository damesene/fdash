import type {
  ManagedProcess,
  PluginHelloAnswer,
  PluginHostExitReason,
  PluginStoreAccess,
  PluginStoreRequest,
} from "@fdash/application";
import { pluginRuntime } from "@fdash/contracts";
import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash/domain";
import type { PoolTimers } from "../process/worker-pool-options.ts";
import { fromRuntimeError, toRuntimeError } from "./runtime-mapping.ts";
import { RuntimeFailure, type RuntimeOutcome, RuntimePeer, runtimeError } from "./runtime-peer.ts";

export type PluginLogLevel = "debug" | "info" | "warn" | "error";

/** What the host announces in `lifecycle.hello` (ADR-0020). */
export interface PluginHostHello {
  readonly hostVersion: string;
  readonly sdkVersions: readonly string[];
  readonly capabilities: readonly string[];
}

/**
 * The core's side of one plugin host process: the runtime interface (ADR-0023) over the process
 * link through a {@link RuntimePeer}, the handshake, guest calls with timeouts, and the host
 * imports a plugin host serves: `log`, and `kv` and `settings` through the plugin store for the
 * caller of the guest call they act for. The rest (`files`, `job`, ...) answer `unsupported`: they
 * exist only in jobs. A message that is not the protocol kills the host. Process mechanics only;
 * `ForkPluginHostPool` owns the hosts.
 */
export class PluginHostProcess {
  readonly pluginId: string;
  readonly #child: ManagedProcess;
  readonly #peer: RuntimePeer;
  readonly #store: PluginStoreAccess;
  /** Callers of the guest calls still running, by call id; host imports act for them. */
  readonly #callers = new Map<number, UserId>();
  readonly exited: Promise<PluginHostExitReason>;
  #protocolError = false;
  #stopRequested = false;
  #done = false;
  #exitReason: PluginHostExitReason = "stopped";
  #onLog: (level: PluginLogLevel, message: string) => void = () => undefined;

  constructor(pluginId: string, child: ManagedProcess, timers: PoolTimers, store: PluginStoreAccess) {
    this.pluginId = pluginId;
    this.#child = child;
    this.#store = store;
    this.#peer = new RuntimePeer({
      link: child,
      serves: pluginRuntime.HOST_METHODS,
      calls: pluginRuntime.GUEST_METHODS,
      timers,
      handle: (method, params) => this.#serve(method, params),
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
        this.#peer.close(runtimeError("ioError", `The plugin host ended (${reason})`));
        resolve(reason);
      });
    });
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
  ): Promise<Result<PluginHelloAnswer, DomainError>> {
    const outcome = await this.#peer.request(
      "lifecycle.hello",
      {
        hello: {
          hostVersion: hello.hostVersion,
          sdkVersions: [...hello.sdkVersions],
          capabilities: [...hello.capabilities],
          context: "host",
          pluginId: this.pluginId,
        },
      },
      timeoutMs,
    );
    if (outcome.ok) {
      const reply = outcome.value as pluginRuntime.HelloReply;
      return ok({ sdkVersion: reply.sdkVersion, requires: reply.requires, uses: reply.uses });
    }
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
    timeoutMs: number,
  ): Promise<Result<unknown, DomainError>> {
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
    return outcome.ok ? ok(outcome.value) : err(this.#failure(outcome));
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
    const request = storeRequestOf(method, params);
    if (request === undefined) {
      throw new RuntimeFailure(runtimeError("unsupported", `'${method}' is not available in a plugin host`));
    }
    const userId = this.#callers.get(Number(params.call));
    if (userId === undefined) {
      throw new RuntimeFailure(runtimeError("invalidInput", "The call this request acts for is not running"));
    }
    const result = await this.#store.handle({ pluginId: this.pluginId, userId }, request);
    if (!result.ok) throw new RuntimeFailure(toRuntimeError(result.error));
    return method === "kv.get" ? (result.value ?? null) : result.value;
  }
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
