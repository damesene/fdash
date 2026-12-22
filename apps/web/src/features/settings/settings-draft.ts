import type { UserSettingsDto } from "@fdash-app/contracts";
import type { DeviceSettings } from "@fdash-app/web-core";

/**
 * The settings dialog's unsaved state: the settings it showed when it opened (changes are
 * compared with them) and the values as edited. Kept while the keyboard shortcuts or action bar
 * page is open, so the dialog comes back with the edits when that page closes (M4-10).
 */
export interface SettingsDraft {
  readonly shown: UserSettingsDto;
  readonly theme: UserSettingsDto["theme"];
  readonly dateFormat: UserSettingsDto["dateFormat"];
  readonly sizeFormat: UserSettingsDto["sizeFormat"];
  readonly showHidden: boolean;
  readonly device: DeviceSettings;
}
