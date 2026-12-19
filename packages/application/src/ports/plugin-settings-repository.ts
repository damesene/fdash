import type { DomainError, Result } from "@fdash/domain";

/**
 * Settings of a plugin, validated against the plugin's settings schema by the caller. Draft for M5.
 * Values marked secret are stored but never returned to the browser (enforced by the use case).
 */
export interface PluginSettingsRepository {
  get(pluginId: string): Promise<Result<Readonly<Record<string, unknown>>, DomainError>>;
  update(
    pluginId: string,
    patch: Readonly<Record<string, unknown>>,
  ): Promise<Result<Readonly<Record<string, unknown>>, DomainError>>;
}
