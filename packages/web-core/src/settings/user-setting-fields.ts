import type { UserSettingsDto } from "@fdash-app/contracts";
import { fieldsOf, type SettingField } from "./setting-field.ts";

const user = fieldsOf<UserSettingsDto>();

/** The user's settings that are a choice or a switch (brief 13): what each is called and offers. */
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
  user.choice("layout", "settings.layout", [
    { value: "auto", textKey: "settings.layoutAuto" },
    { value: "single", textKey: "settings.layoutSingle" },
    { value: "dual", textKey: "settings.layoutDual" },
  ]),
  user.choice("input", "settings.input", [
    { value: "auto", textKey: "settings.inputAuto" },
    { value: "touch", textKey: "settings.inputTouch" },
    { value: "mouse", textKey: "settings.inputMouse" },
  ]),
  // Room the touch UI takes (brief 11.7 item 11, owner decision 2026-12-20): `compact` has rows of 36 px,
  // `comfortable` of 44 px with larger icons. With a mouse the sizes of a computer stay.
  user.choice("density", "settings.density", [
    { value: "compact", textKey: "settings.densityCompact" },
    { value: "comfortable", textKey: "settings.densityComfortable" },
  ]),
  user.choice("mouseSelection", "settings.mouseSelection", [
    { value: "totalCommander", textKey: "settings.mouseTotalCommander" },
    { value: "standard", textKey: "settings.mouseStandard" },
  ]),
  // Total Commander mode only: shown but disabled in Standard, so the page does not shift.
  user.choice(
    "rightButton",
    "settings.rightButton",
    [
      { value: "marks", textKey: "settings.rightButtonMarks" },
      { value: "menu", textKey: "settings.rightButtonMenu" },
    ],
    (values) => values.mouseSelection !== "totalCommander",
  ),
  user.choice("newTabStart", "settings.newTabStart", [
    { value: "currentFolder", textKey: "settings.newTabCurrent" },
    { value: "homeRoot", textKey: "settings.newTabHome" },
  ]),
  user.choice("touchDrop", "settings.touchDrop", [
    { value: "ask", textKey: "settings.touchDropAsk" },
    { value: "copy", textKey: "settings.touchDropCopy" },
    { value: "move", textKey: "settings.touchDropMove" },
  ]),
];
