import {
  PLUGIN_RPC_CANCEL,
  PLUGIN_RPC_ERRORS,
  PLUGIN_RPC_STREAM,
  type PluginAbortSignal,
  PluginRpcCancelParamsSchema,
  PluginRpcMessageSchema,
  PluginRpcStreamParamsSchema,
  pluginRuntime,
} from "@fdash-app/contracts";

/** A failure as the plugin runtime interface carries it (WIT `plugin-error`). */
export type RuntimeError = pluginRuntime.PluginError;

export type RuntimeOutcome<T = unknown> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: RuntimeError };

/** Thrown by a handler for an expected failure; answered with that `plugin-error`. */
export class RuntimeFailure extends Error {
  readonly error: RuntimeError;

  constructor(error: RuntimeError) {
    super(error.message);
    this.name = "RuntimeFailure";
    this.error = error;
  }
}

export function runtimeError(code: RuntimeError["code"], message: string): RuntimeError {
  return { code, message };
}

/** The JSON side of a process link. */
interface PeerLink {
  send(message: unknown): boolean;
}

export interface PeerTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** A request or notification the peer received, with its cancellation. */
export interface IncomingCall {
  /** The request id (the WIT `call-id` of a guest call); `undefined` for a notification. */
  readonly id: number | undefined;
  readonly signal: PluginAbortSignal;
}

type MethodTable = Readonly<Record<string, pluginRuntime.RuntimeMethod>>;

export interface RuntimePeerOptions {
  readonly link: PeerLink;
  /** Methods this side implements (requests and notifications it accepts). */
  readonly serves: MethodTable;
  /** Methods this side calls on the other. */
  readonly calls: MethodTable;
  readonly timers: PeerTimers;
  /** Runs a validated incoming request or notification; its result is validated before it is sent. */
  handle(method: string, params: Readonly<Record<string, unknown>>, call: IncomingCall): unknown;
  /** Maps an exception of `handle` that is not a {@link RuntimeFailure}. */
  unexpected(error: unknown): RuntimeError;
  /** The other side announced an outgoing binary stream for one of its calls (`$/stream`). */
  onStream?(call: number, stream: number): void;
  /** A message that is not a JSON-RPC envelope at all: the link is broken or hostile. */
  onProtocolError(reason: string): void;
}

interface Pending {
  readonly method: string;
  readonly resolve: (outcome: RuntimeOutcome) => void;
  readonly timer: unknown;
}

/**
 * One side of the plugin runtime interface on a process link (ADR-0023): JSON-RPC 2.0 with named
 * parameters in both directions, every message checked first against the envelope and then against
 * the method's generated schemas, `$/cancel` and `$/stream`. Used by the core (plugin host pool,
 * job worker) and by the plugin process, so both sides read and write exactly the same messages.
 *
 * Invalid parameters are answered with an error and the link stays; a message that is not an
 * envelope at all is a protocol error. An invalid result from the other side fails that call.
 */
export class RuntimePeer {
  readonly #options: RuntimePeerOptions;
  readonly #pending = new Map<number, Pending>();
  readonly #incoming = new Map<number, CallSignal>();
  #nextId = 1;
  #closed: RuntimeError | undefined;

  constructor(options: RuntimePeerOptions) {
    this.#options = options;
  }

  /**
   * Sends a request. `params` may be a function of the request id, for guest calls whose
   * `call-info` carries it. Never rejects; a timeout fails with `timeout`.
   */
  start(
    method: string,
    params: Readonly<Record<string, unknown>> | ((id: number) => Readonly<Record<string, unknown>>),
    timeoutMs?: number,
  ): { readonly id: number; readonly done: Promise<RuntimeOutcome> } {
    const id = this.#nextId;
    this.#nextId = id >= 4_294_967_295 ? 1 : id + 1;
    const done = new Promise<RuntimeOutcome>((resolve) => {
      if (this.#closed !== undefined) {
        resolve({ ok: false, error: this.#closed });
        return;
      }
      const timer =
        timeoutMs === undefined
          ? undefined
          : this.#options.timers.setTimeout(() => {
              this.#pending.delete(id);
              resolve({ ok: false, error: runtimeError("timeout", `No answer to '${method}' in time`) });
            }, timeoutMs);
      this.#pending.set(id, { method, resolve, timer });
      const named = typeof params === "function" ? params(id) : params;
      if (!this.#options.link.send({ jsonrpc: "2.0", id, method, params: toJson(named) })) {
        this.#settle(id, { ok: false, error: runtimeError("ioError", "The process link is closed") });
      }
    });
    return { id, done };
  }

  request(
    method: string,
    params: Readonly<Record<string, unknown>> | ((id: number) => Readonly<Record<string, unknown>>),
    timeoutMs?: number,
  ): Promise<RuntimeOutcome> {
    return this.start(method, params, timeoutMs).done;
  }

  notify(method: string, params: Readonly<Record<string, unknown>>): void {
    this.#options.link.send({ jsonrpc: "2.0", method, params: toJson(params) });
  }

  /** Tells the other side its answer to request `id` is no longer needed. */
  cancel(id: number): void {
    this.notify(PLUGIN_RPC_CANCEL, { id });
  }

  /** Announces an outgoing stream of the call `call` (`bytes.open` in the plugin process). */
  announceStream(call: number, stream: number): void {
    this.notify(PLUGIN_RPC_STREAM, { call, stream });
  }

  /** Fails every pending request and aborts every incoming call; the link is gone. */
  close(error: RuntimeError): void {
    this.#closed ??= error;
    for (const id of [...this.#pending.keys()]) this.#settle(id, { ok: false, error });
    for (const signal of this.#incoming.values()) signal.abort();
    this.#incoming.clear();
  }

  /** The signal of an incoming request still running, for host functions acting for it. */
  signalOf(id: number): PluginAbortSignal | undefined {
    return this.#incoming.get(id);
  }

  receive(raw: unknown): void {
    const parsed = PluginRpcMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.#options.onProtocolError("A message is not a JSON-RPC envelope");
      return;
    }
    const message = parsed.data;
    if ("method" in message) {
      void this.#serve(message.method, message.params, "id" in message ? message.id : undefined);
      return;
    }
    if (message.id === null) return;
    const pending = this.#pending.get(message.id);
    if (pending === undefined) return;
    if ("result" in message) {
      const schema = this.#options.calls[pending.method]?.resultSchema;
      const checked = schema?.safeParse(message.result);
      this.#settle(
        message.id,
        checked?.success === true
          ? { ok: true, value: checked.data }
          : { ok: false, error: runtimeError("pluginError", `Invalid result of '${pending.method}'`) },
      );
      return;
    }
    this.#settle(message.id, { ok: false, error: errorFromRpc(message.error) });
  }

  #settle(id: number, outcome: RuntimeOutcome): void {
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    if (pending.timer !== undefined) this.#options.timers.clearTimeout(pending.timer);
    pending.resolve(outcome);
  }

  async #serve(method: string, rawParams: unknown, id: number | undefined): Promise<void> {
    if (method === PLUGIN_RPC_CANCEL || method === PLUGIN_RPC_STREAM) {
      this.#transport(method, rawParams);
      return;
    }
    const entry = this.#options.serves[method];
    const reply = (body: { result: unknown } | { error: unknown }) => {
      if (id !== undefined) this.#options.link.send({ jsonrpc: "2.0", id, ...body });
    };
    if (entry === undefined) {
      reply({ error: { code: PLUGIN_RPC_ERRORS.methodNotFound, message: `Unknown method '${method}'` } });
      return;
    }
    if ((entry.resultSchema === null) !== (id === undefined)) {
      reply({ error: { code: PLUGIN_RPC_ERRORS.invalidRequest, message: `'${method}' is called wrongly` } });
      return;
    }
    const params = entry.paramsSchema.safeParse(rawParams);
    if (!params.success) {
      reply({
        error: { code: PLUGIN_RPC_ERRORS.invalidParams, message: `Invalid parameters of '${method}'` },
      });
      return;
    }
    const signal = new CallSignal();
    if (id !== undefined) this.#incoming.set(id, signal);
    try {
      const value = await this.#options.handle(method, params.data as Record<string, unknown>, {
        id,
        signal,
      });
      if (entry.resultSchema === null) return;
      const result = entry.resultSchema.safeParse(toJson(value ?? null));
      reply(
        result.success
          ? { result: result.data }
          : { error: { code: PLUGIN_RPC_ERRORS.internalError, message: `Invalid result of '${method}'` } },
      );
    } catch (error) {
      const failure = error instanceof RuntimeFailure ? error.error : this.#options.unexpected(error);
      reply({
        error:
          failure.code === "cancelled"
            ? { code: PLUGIN_RPC_ERRORS.cancelled, message: failure.message }
            : { code: PLUGIN_RPC_ERRORS.pluginError, message: failure.message, data: toJson(failure) },
      });
    } finally {
      if (id !== undefined) this.#incoming.delete(id);
    }
  }

  #transport(method: string, rawParams: unknown): void {
    if (method === PLUGIN_RPC_CANCEL) {
      const params = PluginRpcCancelParamsSchema.safeParse(rawParams);
      if (params.success) this.#incoming.get(params.data.id)?.abort();
      return;
    }
    const params = PluginRpcStreamParamsSchema.safeParse(rawParams);
    if (params.success) this.#options.onStream?.(params.data.call, params.data.stream);
  }
}

function errorFromRpc(error: { readonly code: number; readonly message: string; readonly data?: unknown }) {
  if (error.code === PLUGIN_RPC_ERRORS.cancelled) return runtimeError("cancelled", error.message);
  if (error.code === PLUGIN_RPC_ERRORS.pluginError) {
    const data = pluginRuntime.PluginErrorSchema.safeParse(error.data);
    if (data.success) return data.data;
    // A code this side does not know.
    if (error.data !== undefined) return runtimeError("ioError", error.message);
  }
  return runtimeError("pluginError", error.message);
}

/** Plain JSON, as it crosses the link: `undefined` fields dropped, dates as text. */
function toJson(value: unknown): unknown {
  return value === undefined ? null : (JSON.parse(JSON.stringify(value)) as unknown);
}

/** The positional arguments of a call from its named parameters, in WIT order. */
export function positionalArgs(
  method: pluginRuntime.RuntimeMethod,
  params: Readonly<Record<string, unknown>>,
): unknown[] {
  const args = method.params.map((name) => params[name]);
  while (args.length > 0 && args[args.length - 1] === undefined) args.pop();
  return args;
}

/** The named parameters of a call from its positional arguments; absent options are left out. */
export function namedParams(
  method: pluginRuntime.RuntimeMethod,
  args: readonly unknown[],
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  method.params.forEach((name, index) => {
    if (args[index] !== undefined) params[name] = args[index];
  });
  return params;
}

/** A cancellation signal without DOM or Node types (`PluginAbortSignal`). */
export class CallSignal implements PluginAbortSignal {
  #aborted = false;
  readonly #listeners: (() => void)[] = [];

  get aborted(): boolean {
    return this.#aborted;
  }

  onAbort(listener: () => void): void {
    if (this.#aborted) {
      listener();
      return;
    }
    this.#listeners.push(listener);
  }

  abort(): void {
    if (this.#aborted) return;
    this.#aborted = true;
    for (const listener of this.#listeners.splice(0)) listener();
  }
}
