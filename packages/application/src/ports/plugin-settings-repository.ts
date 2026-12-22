import type { DomainError, Result } from "@fdash-app/domain";

/**
 * Settings of a plugin (brief 10.2: `/config/plugin-data/<id>/settings.json`), validated against the
 * plugin's settings schema by the caller. Values marked secret are stored but never returned to
 * the browser (enforced by the use case); plugin code reads all of them through `settings.get`.
 * A plugin without stored settings has an empty object.
 */
export interface PluginSettingsRepository {
  get(pluginId: string): Promise<Result<Readonly<Record<string, unknown>>, DomainError>>;
  update(
    pluginId: string,
    patch: Readonly<Record<string, unknown>>,
  ): Promise<Result<Readonly<Record<string, unknown>>, DomainError>>;
}
