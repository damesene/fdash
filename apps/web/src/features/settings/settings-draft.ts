import type { UserSettingsDto } from "@fdash-app/contracts";
import type { DeviceSettings } from "@fdash-app/web-core";

/**
 * The settings dialog's unsaved state: the settings it showed when it opened (changes are
 * compared with them), the personal settings as edited and this device's settings as edited. Kept
 * while a page opened from the dialog is shown, so the dialog comes back with the edits when that
 * page closes (M4-10). Which fields are edited is `USER_SETTING_FIELDS` and
 * `DEVICE_SETTING_FIELDS` in web-core.
 */
export interface SettingsDraft {
  readonly shown: UserSettingsDto;
  readonly user: UserSettingsDto;
  readonly device: DeviceSettings;
}
