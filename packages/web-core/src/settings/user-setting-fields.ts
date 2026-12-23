import type { UserSettingsDto } from "@fdash-app/contracts";
import { fieldsOf, type SettingField } from "./setting-field.ts";

const user = fieldsOf<UserSettingsDto>();

/** Personal settings stored on the server (brief 13), in the dialog's order. */
export const USER_SETTING_FIELDS: readonly SettingField<UserSettingsDto>[] = [
  user.choice("theme", "settings.theme", [
    { value: "system", textKey: "settings.themeSystem" },
    { value: "light", textKey: "settings.themeLight" },
    { value: "dark", textKey: "settings.themeDark" },
  ]),
  user.choice("dateFormat", "settings.dateFormat", [
    { value: "locale", textKey: "settings.dateLocale" },
    { value: "iso", textKey: "settings.dateIso" },
  ]),
  user.choice("sizeFormat", "settings.sizeFormat", [
    { value: "binary", textKey: "settings.sizeBinary" },
    { value: "decimal", textKey: "settings.sizeDecimal" },
  ]),
  user.toggle("showHidden", "settings.showHidden"),
];
