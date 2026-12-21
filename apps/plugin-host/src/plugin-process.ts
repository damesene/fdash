import {
  namedParams,
  type PeerTimers,
  positionalArgs,
  type RuntimeError,
  RuntimeFailure,
  RuntimePeer,
} from "@fdash/adapters-node";
import { type PluginModule, type PluginRuntimeServices, pluginRuntime } from "@fdash/contracts";
import { PluginBytes, type StreamLink } from "./plugin-bytes.ts";

/** The process link (`MessageTransport` from `connectToParent`) as far as the session uses it. */
interface PluginLink extends StreamLink {
  send(message: unknown): boolean;
  onMessage(listener: (message: unknown) => void): void;
}

export interface PluginProcessOptions {
  readonly link: PluginLink;
  readonly pluginId: string;
  /** Imports the plugin's server entry and answers its default export. */
  readonly load: () => Promise<unknown>;
  /** Ends the process at once: the link carries something that is not the runtime protocol. */
  readonly exit: () => void;
  readonly timers: PeerTimers;
}

type GuestTarget = Record<string, unknown>;

/**
 * The plugin side of the plugin runtime interface (ADR-0023) in a plugin process: the same code
 * serves the plugin host (brief 8.4) and the sandbox of a job (ADR-0013); the context arrives in
 * `lifecycle.hello`. The first `hello` loads the server entry, gives it the host imports (requests
 * to the core over JSON-RPC, `bytes` locally over the link's streams) and answers the plugin's own
 * `hello`. Every later guest call runs the matching export; failures are answered as
 * `plugin-error` values, so a broken plugin never takes the protocol down.
 */
export class PluginProcess {
  readonly #options: PluginProcessOptions;
  readonly #peer: RuntimePeer;
  readonly #bytes: PluginBytes;
  #exports: pluginRuntime.PluginGuestExports | undefined;

  constructor(options: PluginProcessOptions) {
    this.#options = options;
    this.#peer = new RuntimePeer({
      link: options.link,
      serves: pluginRuntime.GUEST_METHODS,
      calls: pluginRuntime.HOST_METHODS,
      timers: options.timers,
      handle: (method, params) => this.#handle(method, params),
      unexpected: (error) => pluginErrorOf(error),
      onProtocolError: () => options.exit(),
    });
    this.#bytes = new PluginBytes(
      options.link,
      (call, stream) => this.#peer.announceStream(call, stream),
      (code, message) => {
        throw new PluginCallError({ code, message });
      },
    );
    options.link.onMessage((message) => this.#peer.receive(message));
  }

  async #handle(method: string, params: Readonly<Record<string, unknown>>) {
    if (method === "lifecycle.hello") return this.#hello(params.hello as pluginRuntime.HostHello);
    const exports = this.#exports;
    if (exports === undefined) throw failure("pluginError", "The plugin is not loaded yet");
    const entry = pluginRuntime.GUEST_METHODS[method as keyof typeof pluginRuntime.GUEST_METHODS];
    const target = (exports as unknown as Record<string, GuestTarget | undefined>)[entry.interface];
    const fn = target?.[entry.func];
    if (typeof fn !== "function") throw failure("unsupported", `The plugin does not implement '${method}'`);
    return (fn as (...args: unknown[]) => unknown).apply(target, positionalArgs(entry, params));
  }

  async #hello(hello: pluginRuntime.HostHello): Promise<unknown> {
    if (hello.pluginId !== this.#options.pluginId) {
      throw failure("invalidInput", `This process runs '${this.#options.pluginId}', not '${hello.pluginId}'`);
    }
    if (this.#exports === undefined) {
      let module: PluginModule;
      try {
        module = toPluginModule(await this.#options.load());
      } catch (error) {
        throw failure("pluginError", `The server entry failed to load: ${messageOf(error)}`.slice(0, 2_000));
      }
      const services: PluginRuntimeServices = {
        signal: (call) => this.#peer.signalOf(call) ?? { aborted: true, onAbort: (listener) => listener() },
      };
      const exports = module.create(this.#imports(), services);
      if (typeof exports?.lifecycle?.hello !== "function") {
        throw failure("pluginError", "The plugin exports no lifecycle.hello");
      }
      this.#exports = exports;
    }
    return this.#exports.lifecycle.hello(hello);
  }

  /** The host imports of the WIT world `base`: requests and notifications to the core. */
  #imports(): pluginRuntime.PluginHostImports {
    const request =
      (method: keyof typeof pluginRuntime.HOST_METHODS) =>
      async (...args: unknown[]): Promise<never> => {
        const outcome = await this.#peer.request(
          method,
          namedParams(pluginRuntime.HOST_METHODS[method], args),
        );
        if (!outcome.ok) throw new PluginCallError(outcome.error);
        return outcome.value as never;
      };
    const notify =
      (method: keyof typeof pluginRuntime.HOST_METHODS) =>
      (...args: unknown[]): void =>
        this.#peer.notify(method, namedParams(pluginRuntime.HOST_METHODS[method], args));
    return {
      log: { write: notify("log.write") },
      kv: {
        get: request("kv.get"),
        set: request("kv.set"),
        delete: request("kv.delete"),
        list: request("kv.list"),
      },
      settings: { get: request("settings.get") },
      source: { read: request("source.read") },
      files: { stat: request("files.stat"), listDir: request("files.listDir"), read: request("files.read") },
      outputs: { mkdir: request("outputs.mkdir"), begin: request("outputs.begin") },
      job: { progress: notify("job.progress"), ask: request("job.ask") },
      http: { fetch: request("http.fetch") },
      bytes: this.#bytes,
    };
  }
}

/**
 * How a host import fails inside plugin code: an `Error` carrying the WIT `plugin-error` fields, so
 * a plugin reads `error.code` and a rethrown error keeps its code on the way back to the core.
 */
class PluginCallError extends Error {
  readonly code: pluginRuntime.ErrorCode;
  readonly details: pluginRuntime.JsonValue | undefined;

  constructor(error: RuntimeError) {
    super(error.message);
    this.name = "PluginCallError";
    this.code = error.code;
    this.details = error.details;
  }
}

function failure(code: pluginRuntime.ErrorCode, message: string): RuntimeFailure {
  return new RuntimeFailure({ code, message });
}

/** What plugin code threw, as a `plugin-error`: its `code` when it carries a valid one. */
function pluginErrorOf(error: unknown): RuntimeError {
  if (typeof error === "object" && error !== null) {
    const record = error as { code?: unknown; message?: unknown; details?: unknown };
    const code = pluginRuntime.ErrorCodeSchema.safeParse(record.code);
    if (code.success) {
      const details = pluginRuntime.JsonValueSchema.safeParse(record.details);
      return {
        code: code.data,
        message: typeof record.message === "string" ? record.message : "",
        ...(record.details !== undefined && details.success ? { details: details.data } : {}),
      };
    }
  }
  return { code: "pluginError", message: messageOf(error).slice(0, 2_000) };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toPluginModule(exported: unknown): PluginModule {
  if (
    typeof exported !== "object" ||
    exported === null ||
    typeof (exported as PluginModule).create !== "function"
  ) {
    throw new Error("The default export is not a plugin (use definePlugin from @fdash/plugin-sdk/server)");
  }
  return exported as PluginModule;
}
