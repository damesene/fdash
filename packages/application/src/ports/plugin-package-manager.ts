import type { DomainError, Result } from "@fdash-app/domain";
import type { PluginManifestInfo, PluginPermissions } from "../plugins/plugin-manifest.ts";
import type { PluginPendingChange } from "../plugins.ts";

/** When a package change takes effect. v1 adapters always answer `afterRestart` (brief 8.4). */
export type PluginChangeEffect = "afterRestart" | "now";

/** An uploaded plugin package, as a stream of bytes with its declared size (when known). */
export interface PluginPackageUpload {
  readonly fileName: string;
  /** The size the client announced (`Content-Length`); the adapter still counts what arrives. */
  readonly sizeBytes?: number;
  readonly data: AsyncIterable<Uint8Array>;
}

/** An unpacked and checked package waiting for the owner's confirmation (OQ-4). */
export interface StagedPluginPackage {
  readonly token: string;
  readonly pluginId: string;
  readonly name: string;
  readonly description?: string;
  readonly version: string;
  /** What the package asks for (brief 8.8), shown before the owner confirms. */
  readonly permissions: PluginPermissions;
  /** The installed version it replaces; absent for a new plugin. */
  readonly upgradeFrom?: string;
  /** When the staged package is discarded unless confirmed (milliseconds since the epoch). */
  readonly expiresAt: number;
}

/** A pending change waiting for the next start. */
export interface PendingPluginChange {
  readonly pluginId: string;
  readonly change: PluginPendingChange;
  /** The staged package's manifest (install and upgrade), so a new plugin can be listed already. */
  readonly manifest?: PluginManifestInfo;
  /** A removal also deletes the plugin's settings and stored data. */
  readonly deleteData?: boolean;
}

/** What applying one pending change at startup did. */
export interface AppliedPluginChange extends PendingPluginChange {
  /** Set when it failed; the change then stays pending and is tried again at the next start. */
  readonly error?: DomainError;
}

/**
 * Installs, upgrades and removes plugin packages (brief 8.4, ADR-0012, OQ-4).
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
 *   rejects ids of built-in plugins (`CONFLICT`), the version already installed (`CONFLICT`) and
 *   packages over the size limits (`VALIDATION_ERROR`), and never activates anything. The
 *   permissions the package requests are returned so the use case can ask the owner to confirm
 *   before `commit`. A staged package is discarded when it expires unconfirmed.
 * - A plugin has at most one pending change; a new one replaces the previous one.
 * - Nothing outside the plugin directories and the plugin's data folder is written.
 *
 * Errors: `VALIDATION_ERROR` for an invalid package, `CONFLICT` for a built-in id or the installed
 * version, `NOT_FOUND` for an unknown plugin, token or pending change, `IO_ERROR` for storage
 * failures.
 */
export interface PluginPackageManager {
  /** When changes made through this adapter take effect. Known before any change is made. */
  readonly changeEffect: PluginChangeEffect;

  /** Unpacks and validates a package; returns a staging token and what it asks for. */
  stageInstall(upload: PluginPackageUpload): Promise<Result<StagedPluginPackage, DomainError>>;

  /** Confirms a staged install or upgrade after the owner accepted its permissions. */
  commit(token: string): Promise<Result<PendingPluginChange, DomainError>>;

  /** Marks an installed plugin for removal; built-in plugins cannot be removed (`CONFLICT`). */
  stageRemove(
    pluginId: string,
    options: { readonly deleteData: boolean },
  ): Promise<Result<PendingPluginChange, DomainError>>;

  /** Discards a plugin's pending change (`NOT_FOUND` when it has none). */
  cancelPending(pluginId: string): Promise<Result<void, DomainError>>;

  listPending(): Promise<Result<readonly PendingPluginChange[], DomainError>>;

  /**
   * Applies pending changes (remove, upgrade, install) and discards staged packages that were never
   * confirmed. Called once at startup before plugins load. A failing change is reported per plugin,
   * stays pending and never stops the server.
   */
  applyPending(): Promise<readonly AppliedPluginChange[]>;
}
