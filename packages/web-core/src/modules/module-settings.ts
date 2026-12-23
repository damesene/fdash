import type { DeviceSettings } from "../layout/device-settings.ts";
import type { ModuleDeviceSetting } from "./core-module.ts";
import { ENABLED_MODULES } from "./registry.ts";

type DeclaredSetting = ModuleDeviceSetting & { readonly moduleId: string };

/** Where a module's device setting is stored in `DeviceSettings.modules`. */
export function moduleSettingName(moduleId: string, key: string): string {
  return `${moduleId}.${key}`;
}

/**
 * A module's device setting (ADR-0031): the value the user chose on this device, else the
 * module's declared default (`false` for a setting no enabled module declares).
 */
export function moduleSetting(
  settings: DeviceSettings,
  moduleId: string,
  key: string,
  declared: readonly DeclaredSetting[] = ENABLED_MODULES.deviceSettings,
): boolean {
  const stored = settings.modules[moduleSettingName(moduleId, key)];
  if (stored !== undefined) return stored;
  return declared.find((setting) => setting.moduleId === moduleId && setting.key === key)?.default ?? false;
}

/** The settings with a module's device setting changed. */
export function withModuleSetting(
  settings: DeviceSettings,
  moduleId: string,
  key: string,
  value: boolean,
): DeviceSettings {
  return { ...settings, modules: { ...settings.modules, [moduleSettingName(moduleId, key)]: value } };
}
