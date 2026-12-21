import {
  type CoreToPluginHost,
  CoreToPluginHostSchema,
  type JsonRpcResponse,
  PluginHostCallParamsSchema,
  type PluginHostToCore,
} from "@fdash/contracts";
import { type PluginModule, toPluginModule } from "./plugin-module.ts";

/** JSON-RPC error codes the host answers with. */
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const PLUGIN_FAILED = -32000;

/** The part of the `MessageTransport` (from `connectToParent`) the session uses. */
interface HostLink {
  send(message: unknown): boolean;
  onMessage(listener: (message: unknown) => void): void;
  close(): void;
}

export interface HostSessionOptions {
  readonly transport: HostLink;
  readonly pluginId: string;
  /** Imports the plugin's server entry and answers its default export. */
  readonly load: () => Promise<unknown>;
  /** Ends the process at once (the core treats any exit it did not ask for as a crash). */
  readonly exit: () => void;
}

/**
 * One plugin host process serving one plugin (brief 8.1): answers the core's `hello` after loading
 * the plugin, runs the calls it receives and reports their results. A message that is not valid
 * ends the process: the core and the host share the contract, so it is a bug.
 */
export class HostSession {
  readonly #options: HostSessionOptions;
  #plugin: PluginModule | undefined;

  constructor(options: HostSessionOptions) {
    this.#options = options;
    options.transport.onMessage((message) => void this.#receive(message));
  }

  async #receive(raw: unknown): Promise<void> {
    const parsed = CoreToPluginHostSchema.safeParse(raw);
    if (!parsed.success) {
      this.#options.exit();
      return;
    }
    const message: CoreToPluginHost = parsed.data;
    if ("type" in message) {
      await this.#hello();
      return;
    }
    this.#send(await this.#call(message.id, message.method, message.params));
  }

  async #hello(): Promise<void> {
    let loaded: PluginModule | string;
    try {
      loaded = toPluginModule(await this.#options.load());
    } catch (error) {
      loaded = `The server entry failed to load: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (typeof loaded === "string") {
      this.#send({ type: "loadFailed", message: loaded.slice(0, 2_000) });
      // Closing flushes the message first; the host ends when the link is gone.
      this.#options.transport.close();
      return;
    }
    this.#plugin = loaded;
    this.#send({
      type: "helloReply",
      sdkVersion: loaded.sdkVersion,
      requires: [...loaded.requires],
      uses: [...loaded.uses],
    });
  }

  async #call(id: number | string, method: string, params: unknown): Promise<JsonRpcResponse> {
    const failure = (code: number, message: string): JsonRpcResponse => ({
      jsonrpc: "2.0",
      id,
      error: { code, message },
    });
    const plugin = this.#plugin;
    if (plugin === undefined) return failure(PLUGIN_FAILED, "The plugin is not loaded");
    const checked = PluginHostCallParamsSchema.safeParse(params);
    if (!checked.success || checked.data.pluginId !== this.#options.pluginId) {
      return failure(INVALID_PARAMS, "Invalid call parameters");
    }
    try {
      if (method === "activate") {
        await plugin.activate();
        return { jsonrpc: "2.0", id, result: null };
      }
      if (method === "deactivate") {
        await plugin.deactivate();
        return { jsonrpc: "2.0", id, result: null };
      }
      const run = plugin.method(method);
      if (run === undefined) return failure(METHOD_NOT_FOUND, `The plugin has no method '${method}'`);
      const result: unknown = await run(checked.data.args);
      // Results cross the process boundary as JSON: whatever does not survive it is not sent.
      return { jsonrpc: "2.0", id, result: JSON.parse(JSON.stringify(result ?? null)) as unknown };
    } catch (error) {
      return failure(PLUGIN_FAILED, error instanceof Error ? error.message : String(error));
    }
  }

  #send(message: PluginHostToCore): void {
    this.#options.transport.send(message);
  }
}
