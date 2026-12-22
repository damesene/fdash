import type { DomainError, Result } from "@fdash-app/domain";
import type { Revisioned } from "../settings.ts";

/** The stored values of one plugin's settings, by field. */
export type PluginSettingsValues = Readonly<Record<string, unknown>>;

/** A change of stored settings: fields to set and fields to remove (back to their default). */
export interface PluginSettingsChange {
  readonly set: PluginSettingsValues;
  readonly remove: readonly string[];
}

/**
 * Settings of a plugin (brief 10.2: `/config/plugin-data/<id>/settings.json`), with a revision
 * (ADR-0019): 0 while nothing is stored, one more with every change. The caller validates values
 * against the plugin's settings schema. Values marked secret are stored like the others but never
 * returned to the browser (enforced by the use cases); plugin code reads all of them through
 * `settings.get`. A plugin without stored settings has an empty object.
 */
export interface PluginSettingsRepository {
  get(pluginId: string): Promise<Result<Revisioned<PluginSettingsValues>, DomainError>>;
  /**
   * Applies a change based on `baseRevision`; `CONFLICT` with `details.currentRevision` when the
   * stored settings changed meanwhile, and nothing is written.
   */
  update(
    pluginId: string,
    change: PluginSettingsChange,
    baseRevision: number,
  ): Promise<Result<Revisioned<PluginSettingsValues>, DomainError>>;
}
