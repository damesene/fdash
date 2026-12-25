import type { UserSettingsDto } from "@fdash-app/contracts";
import { DEVICE_SETTING_FIELDS } from "../../layout/device-settings.ts";
import { moduleSetting, moduleSettingName, withModuleSetting } from "../../modules/module-settings.ts";
import { ENABLED_MODULES } from "../../modules/registry.ts";
import { type SettingField, settingValue, withSettingValue } from "../setting-field.ts";
import { USER_SETTING_FIELDS } from "../user-setting-fields.ts";
import type { SettingsCategoryId } from "./setting-category.ts";
import type { AppSettingRow, SettingControl } from "./setting-row.ts";

/** Rows that belong together under a heading. */
export interface SettingsSection {
  readonly category: SettingsCategoryId;
  readonly titleKey: string;
  readonly rows: readonly AppSettingRow[];
}

/** The row of a field of the settings tables; its explanation is `settings.help.<key>`. */
function fieldRow<S>(
  target: "user" | "device",
  fields: readonly SettingField<S>[],
  key: string,
  valuesOf: (values: Parameters<AppSettingRow["read"]>[0]) => S,
): AppSettingRow {
  const field = fields.find((one) => one.key === key);
  if (field === undefined) throw new Error(`There is no setting ${target}.${key}`);
  const control: SettingControl =
    field.kind === "toggle"
      ? { kind: "toggle" }
      : {
          kind: "choice",
          options: field.options.map(({ value, textKey }) => ({ value, text: { key: textKey } })),
        };
  return {
    id: `${target}.${key}`,
    label: { key: field.labelKey },
    description: { key: `settings.help.${key}` },
    control,
    read: (values) => settingValue(valuesOf(values), field),
    change: (values, value) => {
      if (typeof value !== "string" && typeof value !== "boolean") return null;
      const before = valuesOf(values);
      const after = withSettingValue(before, field, value);
      return after === before ? null : { target, patch: { [field.key]: value } };
    },
    applies: (values) => field.kind === "toggle" || field.disabledWhen?.(valuesOf(values)) !== true,
  };
}

const user = (key: keyof UserSettingsDto) =>
  fieldRow("user", USER_SETTING_FIELDS, key, (values) => values.user);
const device = (key: string) => fieldRow("device", DEVICE_SETTING_FIELDS, key, (values) => values.device);

const HOME_FOLDER: AppSettingRow = {
  id: "user.homeFolder",
  label: { key: "settings.homeFolder" },
  description: { key: "settings.help.homeFolder" },
  control: { kind: "folder" },
  read: ({ user }) => user.homeFolder ?? null,
  change: (_, value) =>
    value === null || (typeof value === "object" && "rootId" in value)
      ? { target: "user", patch: { homeFolder: value } }
      : null,
  applies: () => true,
};

type Sort = UserSettingsDto["defaultSort"];
const SORTS: readonly Sort[] = (["name", "ext", "size", "mtime"] as const).flatMap((key) =>
  (key === "size" || key === "mtime" ? (["desc", "asc"] as const) : (["asc", "desc"] as const)).map(
    (dir) => ({ key, dir }),
  ),
);
const sortId = ({ key, dir }: Sort) => `${key}-${dir}`;

const DEFAULT_SORT: AppSettingRow = {
  id: "user.defaultSort",
  label: { key: "settings.defaultSort" },
  description: { key: "settings.help.defaultSort" },
  control: {
    kind: "choice",
    options: SORTS.map((sort) => ({
      value: sortId(sort),
      text: { key: `settings.sorts.${sortId(sort)}` },
    })),
  },
  read: ({ user }) => sortId(user.defaultSort),
  change: (_, value) => {
    const sort = SORTS.find((one) => sortId(one) === value);
    return sort === undefined ? null : { target: "user", patch: { defaultSort: sort } };
  },
  applies: () => true,
};

const POLICIES: readonly UserSettingsDto["defaultConflictPolicy"][] = [
  "ask",
  "overwrite",
  "overwriteIfNewer",
  "skip",
  "rename",
];

const CONFLICT_POLICY: AppSettingRow = {
  id: "user.defaultConflictPolicy",
  label: { key: "settings.conflictPolicy" },
  description: { key: "settings.help.conflictPolicy" },
  control: {
    kind: "choice",
    options: POLICIES.map((value) => ({ value, text: { key: `settings.conflictPolicies.${value}` } })),
  },
  read: ({ user }) => user.defaultConflictPolicy,
  change: (_, value) => {
    const policy = POLICIES.find((one) => one === value);
    return policy === undefined ? null : { target: "user", patch: { defaultConflictPolicy: policy } };
  },
  applies: () => true,
};

/** The settings the enabled feature modules declare (ADR-0031), in module order. */
const MODULE_ROWS: readonly AppSettingRow[] = ENABLED_MODULES.deviceSettings.map(
  ({ moduleId, key, labelKey }) => ({
    id: `module.${moduleSettingName(moduleId, key)}`,
    label: { key: labelKey },
    control: { kind: "toggle" },
    read: ({ device }) => moduleSetting(device, moduleId, key),
    change: ({ device }, value) =>
      typeof value === "boolean"
        ? { target: "device", patch: { modules: withModuleSetting(device, moduleId, key, value).modules } }
        : null,
    applies: () => true,
  }),
);

function section(
  category: SettingsCategoryId,
  title: string,
  rows: readonly AppSettingRow[],
): readonly SettingsSection[] {
  return rows.length === 0 ? [] : [{ category, titleKey: `settings.sections.${title}`, rows }];
}

/** Every setting of the app in its place: the pages and the search are drawn from this. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  ...section("appearance", "colours", [user("theme")]),
  ...section("appearance", "formats", [user("dateFormat"), user("sizeFormat")]),
  ...section("files", "lists", MODULE_ROWS),
  ...section("files", "newTabs", [HOME_FOLDER, DEFAULT_SORT, user("showHidden"), device("newTabStart")]),
  ...section("files", "transfers", [CONFLICT_POLICY, device("touchDrop")]),
  ...section("input", "window", [device("layout"), device("input")]),
  ...section("input", "mouse", [device("mouseSelection"), device("rightButton")]),
  ...section("input", "touch", [device("density")]),
];
