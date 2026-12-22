import type { DomainError, Result } from "@fdash-app/domain";
import type { Revisioned } from "../settings.ts";

/**
 * What the core remembers about a plugin between starts (brief 10.2). A plugin without a record is
 * enabled. `failed` is never stored: it is found again at every start from the package.
 */
export interface PluginStateRecord {
  readonly id: string;
  readonly enabled: boolean;
  /** Who switched it off: the owner, or the core after repeated crashes (brief 8.10). */
  readonly disabledBy?: "owner" | "crashes";
  readonly reason?: string;
  /** Crashes within the window that led to the automatic disabling; 0 otherwise. */
  readonly crashCount: number;
  /** For installed plugins: the version folder in use (`plugins/<id>/<version>/`). */
  readonly installedVersion?: string;
}

/**
 * Global plugin state, one document with one revision (`plugins/state.json`, ADR-0018, ADR-0019).
 * Records of plugins that are gone are kept until their data is deleted.
 *
 * Errors: `CONFLICT` (`details.currentRevision`) when `baseRevision` is stale; `IO_ERROR` when the
 * file cannot be read, is invalid or cannot be written (the server never overwrites an invalid
 * file).
 */
export interface PluginStateRepository {
  /** The stored records; an empty list at revision 0 when nothing was stored yet. */
  load(): Promise<Result<Revisioned<readonly PluginStateRecord[]>, DomainError>>;
  replace(
    records: readonly PluginStateRecord[],
    baseRevision: number,
  ): Promise<Result<Revisioned<readonly PluginStateRecord[]>, DomainError>>;
}
