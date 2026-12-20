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

/** Events of the pool, already validated by the adapter. */
export type PluginHostEvent =
  | {
      readonly type: "log";
      readonly pluginId: string;
      readonly level: "debug" | "info" | "warn" | "error";
      readonly message: string;
    }
  /**
   * A host process ended. `pluginIds` lists every plugin it served at that moment, so a shared host
   * reports one crash for all of them. Emitted exactly once per host process.
   */
  | { readonly type: "exited"; readonly pluginIds: readonly string[]; readonly reason: PluginHostExitReason };

/**
 * Starts, calls and releases plugin hosts. Process mechanics only: when to activate, idle shutdown,
 * crash counting, backoff and auto-disable belong to the application's plugin coordinator (ADR-0011,
 * mirroring `JobCoordinator` and `WorkerPool` in ADR-0007).
 *
 * The coordinator thinks in plugins, never in processes: whether one host serves one plugin or
 * several is this adapter's decision, invisible to the coordinator. Draft for M5.
 *
 * Promises:
 * - Hosts run with the Node permission model and the granted permissions of their plugins only.
 * - Every message from a host is validated; an invalid one kills the host (`protocolError`).
 * - Calls never throw; timeout, crash or an invalid response fail with `PLUGIN_ERROR`.
 */
export interface PluginHostPool {
  /** Receives events of every host. Set once by the coordinator. */
  onEvent(listener: (event: PluginHostEvent) => void): void;

  /**
   * Makes sure `pluginId` is loaded in a host (starting one or loading it into a shared host) and
   * calls `activate`. Idempotent for an active plugin.
   */
  activate(pluginId: string): Promise<Result<void, DomainError>>;

  /** Calls a method of an active plugin. Returns the raw JSON-RPC result for the caller to validate. */
  call(request: PluginHostCall): Promise<Result<unknown, DomainError>>;

  /**
   * Deactivates one plugin (disable, idle shutdown, before a live package change). A host that serves
   * no plugin any more is stopped; other plugins of a shared host keep running.
   */
  release(pluginId: string): Promise<void>;

  /** Stops every host. Called once at shutdown. */
  stopAll(): Promise<void>;
}
