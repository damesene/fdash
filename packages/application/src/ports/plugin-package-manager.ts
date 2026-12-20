import type { DomainError, Result } from "@fdash/domain";
import type { PluginPendingChange } from "../plugins.ts";

/** When a package change takes effect. v1 adapters always answer `afterRestart` (brief 8.4). */
export type PluginChangeEffect = "afterRestart" | "now";

/** An uploaded plugin package, as a stream of bytes with its declared size. */
export interface PluginPackageUpload {
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly data: AsyncIterable<Uint8Array>;
}

/** A pending change waiting for the next start. */
export interface PendingPluginChange {
  readonly pluginId: string;
  readonly change: PluginPendingChange;
}

/**
 * Installs, upgrades and removes plugin packages. Draft for M5.
 *
 * v1 stages every change in a pending area and applies it at the next start (`applyPending`). An
 * adapter that installs live has `changeEffect: "now"` instead: use cases, contracts and the UI
 * handle both, so live installation needs no change outside adapters.
 *
 * Use-case order, fixed for both effects: (1) `stageInstall`; (2) the owner confirms the
 * permissions; (3) when `changeEffect` is `now`, cancel the plugin's running tasks and
 * `PluginHostPool.release` it (upgrade, removal); (4) `commit` or `stageRemove`; (5) publish
 * `plugins.changed`. `PluginRegistry` reflects the result of step 4 immediately: a pending change for
 * `afterRestart`, the new state for `now`.
 *
 * Promises:
 * - `stageInstall` unpacks to a temporary location, validates the manifest and the SDK range,
 *   rejects ids of built-in plugins (`CONFLICT`) and never activates anything. The permissions the
 *   package requests are returned so the use case can ask the owner to confirm before `commit`.
 * - Nothing outside the plugin directories is written.
 *
 * Errors: `VALIDATION_ERROR` for an invalid package, `CONFLICT` for a built-in id, `NOT_FOUND` for an
 * unknown plugin, `IO_ERROR` for storage failures.
 */
export interface PluginPackageManager {
  /** When changes made through this adapter take effect. Known before any change is made. */
  readonly changeEffect: PluginChangeEffect;

  /** Unpacks and validates a package; returns a staging token and what it asks for. */
  stageInstall(upload: PluginPackageUpload): Promise<
    Result<
      {
        readonly token: string;
        readonly pluginId: string;
        readonly version: string;
        readonly permissions: readonly string[];
      },
      DomainError
    >
  >;

  /** Confirms a staged install or upgrade after the owner accepted its permissions. */
  commit(token: string): Promise<Result<void, DomainError>>;

  /** Marks an installed plugin for removal; built-in plugins cannot be removed (`CONFLICT`). */
  stageRemove(
    pluginId: string,
    options: { readonly deleteData: boolean },
  ): Promise<Result<void, DomainError>>;

  /** Discards a plugin's pending change. */
  cancelPending(pluginId: string): Promise<Result<void, DomainError>>;

  listPending(): Promise<Result<readonly PendingPluginChange[], DomainError>>;

  /**
   * Applies pending changes (remove, upgrade, install). Called once at startup before plugins load.
   * A failing change is reported per plugin and never stops the server.
   */
  applyPending(): Promise<readonly { readonly pluginId: string; readonly error?: DomainError }[]>;
}
