import type { DomainError, Result } from "@fdash/domain";

/** Why a plugin host process ended. */
export type PluginHostExitReason =
  /** Stopped on request (idle shutdown, plugin disabled, server shutdown). */
  | "stopped"
  /** Exited without being asked (non-zero exit, signal, out of memory). */
  | "crashed"
  /** Sent an invalid message and was killed. */
  | "protocolError";

/** A method call into plugin code. `method` is one of the host methods of the plugin RPC contract. */
export interface PluginHostCall {
  readonly pluginId: string;
  readonly method: string;
  readonly params: unknown;
  readonly timeoutMs: number;
}

/** Events of one host, already validated by the adapter. */
export type PluginHostEvent =
  | {
      readonly type: "log";
      readonly pluginId: string;
      readonly level: "debug" | "info" | "warn" | "error";
      readonly message: string;
    }
  /**
   * Always the last event of a host. `pluginIds` lists every plugin the host served, so a shared host
   * reports one crash for all of them.
   */
  | { readonly type: "exited"; readonly pluginIds: readonly string[]; readonly reason: PluginHostExitReason };

/** Control of one running host. */
export interface PluginHostHandle {
  /** Plugins this host serves (one for a per-plugin host, several for a shared host). */
  readonly pluginIds: readonly string[];

  /**
   * Calls a method. Fails with `PLUGIN_ERROR` on timeout, crash or an invalid response; never throws.
   * The result is the raw JSON-RPC result; the caller validates it against the method's contract.
   */
  call(request: PluginHostCall): Promise<Result<unknown, DomainError>>;

  /** Asks the host to deactivate its plugins and exit; kills it after the grace period. */
  stop(): Promise<void>;
}

/**
 * Starts, calls and stops plugin host processes. Process mechanics only: when to activate, idle
 * shutdown, crash counting, backoff and auto-disable belong to the application's plugin coordinator
 * (ADR-0011, mirroring `JobCoordinator` and `WorkerPool` in ADR-0007).
 *
 * Whether a host serves one plugin or several is this adapter's decision: `hostFor` returns the
 * handle serving `pluginId`, starting a host when needed. Draft for M5.
 *
 * Promises:
 * - Hosts run with the Node permission model and the plugin's granted permissions only.
 * - Every message from a host is validated; an invalid one kills the host (`protocolError`).
 * - `listener` receives `exited` exactly once per host, last.
 */
export interface PluginHostPool {
  hostFor(
    pluginId: string,
    listener: (event: PluginHostEvent) => void,
  ): Promise<Result<PluginHostHandle, DomainError>>;

  /** Stops every host. Called once at shutdown. */
  stopAll(): Promise<void>;
}
