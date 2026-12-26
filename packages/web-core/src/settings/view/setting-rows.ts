import type { UserSettingsDto } from "@fdash-app/contracts";
import type { ModuleSetting } from "../../modules/core-module.ts";
import { moduleSetting, moduleSettingName } from "../../modules/module-settings.ts";
import { ENABLED_MODULES } from "../../modules/registry.ts";
import { settingValue, withSettingValue } from "../setting-field.ts";
import { USER_SETTING_FIELDS } from "../user-setting-fields.ts";
import type { SettingsCategoryId } from "./setting-category.ts";
import type { AppSettingRow, SettingControl } from "./setting-row.ts";

/** Rows that belong together under a heading. */
export interface SettingsSection {
  readonly category: SettingsCategoryId;
  readonly titleKey: string;
  readonly rows: readonly AppSettingRow[];
}

/** What the rows of one field of the settings have in common. */
function ofField(
  key: keyof UserSettingsDto,
): Pick<AppSettingRow, "id" | "description" | "back" | "isIn" | "applies"> {
  return {
    id: key,
    description: { key: `settings.help.${key}` },
    back: () => ({ [key]: null }),
    isIn: (set) => key in set,
    applies: () => true,
  };
}

/** The row of a field of the settings table. */
function fieldRow(key: keyof UserSettingsDto): AppSettingRow {
  const field = USER_SETTING_FIELDS.find((one) => one.key === key);
  if (field === undefined) throw new Error(`There is no setting ${key}`);
  const control: SettingControl =
    field.kind === "toggle"
      ? { kind: "toggle" }
      : {
          kind: "choice",
          options: field.options.map(({ value, textKey }) => ({ value, text: { key: textKey } })),
        };
  return {
    ...ofField(key),
    label: { key: field.labelKey },
    control,
    read: (values) => settingValue(values, field),
    change: (values, value) => {
      if (typeof value !== "string" && typeof value !== "boolean") return null;
      return withSettingValue(values, field, value) === values ? null : { [key]: value };
    },
    applies: (values) => field.kind === "toggle" || field.disabledWhen?.(values) !== true,
  };
}

const HOME_FOLDER: AppSettingRow = {
  ...ofField("homeFolder"),
  label: { key: "settings.homeFolder" },
  control: { kind: "folder" },
  read: (values) => values.homeFolder ?? null,
  change: (_, value) =>
    typeof value === "object" && value !== null && "rootId" in value ? { homeFolder: value } : null,
};

type Sort = UserSettingsDto["defaultSort"];
const SORTS: readonly Sort[] = (["name", "ext", "size", "mtime"] as const).flatMap((key) =>
  (key === "size" || key === "mtime" ? (["desc", "asc"] as const) : (["asc", "desc"] as const)).map(
    (dir) => ({ key, dir }),
  ),
);
const sortId = ({ key, dir }: Sort) => `${key}-${dir}`;

const DEFAULT_SORT: AppSettingRow = {
  ...ofField("defaultSort"),
  label: { key: "settings.defaultSort" },
  control: {
    kind: "choice",
    options: SORTS.map((sort) => ({
      value: sortId(sort),
      text: { key: `settings.sorts.${sortId(sort)}` },
    })),
  },
  read: (values) => sortId(values.defaultSort),
  change: (_, value) => {
    const sort = SORTS.find((one) => sortId(one) === value);
    return sort === undefined ? null : { defaultSort: sort };
  },
};

const POLICIES: readonly UserSettingsDto["defaultConflictPolicy"][] = [
  "ask",
  "overwrite",
  "overwriteIfNewer",
  "skip",
  "rename",
];

const CONFLICT_POLICY: AppSettingRow = {
  ...ofField("defaultConflictPolicy"),
  label: { key: "settings.conflictPolicy" },
  description: { key: "settings.help.conflictPolicy" },
  control: {
    kind: "choice",
    options: POLICIES.map((value) => ({ value, text: { key: `settings.conflictPolicies.${value}` } })),
  },
  read: (values) => values.defaultConflictPolicy,
  change: (_, value) => {
    const policy = POLICIES.find((one) => one === value);
    return policy === undefined ? null : { defaultConflictPolicy: policy };
  },
};

/** The row of a setting a feature module declares (ADR-0031). */
function moduleRow({ moduleId, key, labelKey }: (typeof ENABLED_MODULES.settings)[number]): AppSettingRow {
  const name = moduleSettingName(moduleId, key);
  return {
    id: `module.${name}`,
    label: { key: labelKey },
    control: { kind: "toggle" },
    read: (values) => moduleSetting(values, moduleId, key),
    change: (_, value) => (typeof value === "boolean" ? { modules: { [name]: value } } : null),
    back: () => ({ modules: { [name]: null } }),
    isIn: ({ modules }) => modules !== undefined && name in modules,
    applies: () => true,
  };
}

/** A section of the app's own; those modules put there come first. */
function section(
  category: ModuleSetting["category"],
  title: string,
  rows: readonly AppSettingRow[],
): SettingsSection {
  const ofModules = ENABLED_MODULES.settings.filter(
    (setting) => setting.category === category && setting.section === title,
  );
  return {
    category,
    titleKey: `settings.sections.${title}`,
    rows: [...ofModules.map(moduleRow), ...rows],
  };
}

/** Every setting of the app in its place: the pages and the search are drawn from this. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  section("appearance", "colours", [fieldRow("theme")]),
  section("appearance", "formats", [fieldRow("dateFormat"), fieldRow("sizeFormat")]),
  section("files", "lists", []),
  section("files", "newTabs", [HOME_FOLDER, DEFAULT_SORT, fieldRow("showHidden"), fieldRow("newTabStart")]),
  section("files", "transfers", [CONFLICT_POLICY, fieldRow("touchDrop")]),
  section("input", "window", [fieldRow("layout"), fieldRow("input")]),
  section("input", "mouse", [fieldRow("mouseSelection"), fieldRow("rightButton")]),
  section("input", "touch", [fieldRow("density")]),
].filter(({ rows }) => rows.length > 0);
