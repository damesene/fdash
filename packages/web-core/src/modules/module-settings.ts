import { MODULE_SETTINGS, type UserSettingsDto } from "@fdash-app/contracts";

/** The settings of modules among the user's. */
type WithModules = Pick<UserSettingsDto, "modules">;

/** Where a module's setting is in `modules` of the user's settings. */
export function moduleSettingName(moduleId: string, key: string): string {
  return `${moduleId}.${key}`;
}

/** An on/off setting of a module: its value, else its declared default (off for one nobody declares). */
export function moduleSetting(settings: WithModules, moduleId: string, key: string): boolean {
  const name = moduleSettingName(moduleId, key);
  return (settings.modules[name] ?? MODULE_SETTINGS[name]?.default) === true;
}

/** The settings with one of a module changed. */
export function withModuleSetting<S extends WithModules>(
  settings: S,
  moduleId: string,
  key: string,
  value: boolean,
): S {
  return { ...settings, modules: { ...settings.modules, [moduleSettingName(moduleId, key)]: value } };
}
