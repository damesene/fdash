import type { FormSchema, PluginSettingsResponseDto, UserSettingsDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { DEFAULT_DEVICE_SETTINGS, DEVICE_SETTING_FIELDS } from "../../layout/device-settings.ts";
import { ENABLED_MODULES } from "../../modules/registry.ts";
import { USER_SETTING_FIELDS } from "../user-setting-fields.ts";
import {
  pluginRows,
  pluginSettingChange,
  SETTINGS_CATEGORIES,
  SETTINGS_SECTIONS,
  type SettingsSearchEntry,
  type SettingsValues,
  searchSettings,
} from "./index.ts";

const user: UserSettingsDto = {
  theme: "system",
  dateFormat: "locale",
  sizeFormat: "binary",
  keymap: {},
  defaultConflictPolicy: "ask",
  newTabLocation: "home",
  defaultViewMode: "details",
  defaultSort: { key: "name", dir: "asc" },
  showHidden: false,
  actionBar: { browsing: [], selection: [] },
  defaultViewers: {},
};
const values: SettingsValues = { user, device: DEFAULT_DEVICE_SETTINGS };
const rows = SETTINGS_SECTIONS.flatMap((section) => section.rows);
const row = (id: string) => {
  const found = rows.find((one) => one.id === id);
  if (found === undefined) throw new Error(`no row ${id}`);
  return found;
};

describe("the rows of the settings", () => {
  it("have every setting of the tables and of the modules in one place", () => {
    const ids = rows.map((one) => one.id);
    expect(new Set(ids).size).toBe(ids.length);
    const expected = [
      ...USER_SETTING_FIELDS.map((field) => `user.${field.key}`),
      ...DEVICE_SETTING_FIELDS.map((field) => `device.${field.key}`),
      ...ENABLED_MODULES.deviceSettings.map(({ moduleId, key }) => `module.${moduleId}.${key}`),
    ];
    expect(ids).toEqual(expect.arrayContaining(expected));
    const categories = SETTINGS_CATEGORIES.map((category) => category.id);
    for (const section of SETTINGS_SECTIONS) expect(categories).toContain(section.category);
  });

  it("read a value and say what a change of it sends, to the user's settings or this device's", () => {
    expect(row("user.theme").read(values)).toBe("system");
    expect(row("user.theme").change(values, "dark")).toEqual({ target: "user", patch: { theme: "dark" } });
    expect(row("user.theme").change(values, "sepia")).toBeNull();
    expect(row("device.layout").change(values, "dual")).toEqual({
      target: "device",
      patch: { layout: "dual" },
    });
  });

  it("offer the order of new tabs as one choice", () => {
    const sort = row("user.defaultSort");
    expect(sort.read(values)).toBe("name-asc");
    expect(sort.change(values, "mtime-desc")).toEqual({
      target: "user",
      patch: { defaultSort: { key: "mtime", dir: "desc" } },
    });
    expect(sort.change(values, "colour-asc")).toBeNull();
  });

  it("set and remove the home folder", () => {
    const home = row("user.homeFolder");
    const folder = { rootId: "media", segments: ["Photos"] };
    expect(home.read(values)).toBeNull();
    expect(home.read({ ...values, user: { ...user, homeFolder: folder } })).toEqual(folder);
    expect(home.change(values, folder)).toEqual({ target: "user", patch: { homeFolder: folder } });
    expect(home.change(values, null)).toEqual({ target: "user", patch: { homeFolder: null } });
  });

  it("say that the right button applies to the Total Commander mouse only", () => {
    const right = row("device.rightButton");
    expect(right.applies(values)).toBe(true);
    const standard = { ...values, device: { ...values.device, mouseSelection: "standard" as const } };
    expect(right.applies(standard)).toBe(false);
  });
});

const entries: readonly SettingsSearchEntry[] = [
  { id: "a", category: "appearance", label: "File sizes", texts: ["Binary counts 1,024 bytes"] },
  { id: "b", category: "input", label: "Příliš žluté řádky", texts: ["Výška"] },
  { id: "c", category: "plugins", label: "Checksum", texts: ["Computes checksums", "Built in"] },
];
const find = (query: string) => searchSettings(entries, query, "cs");

describe("searchSettings", () => {
  it("finds without regard to case and accents and marks the place in the label", () => {
    expect(find("SIZE")).toEqual([{ id: "a", category: "appearance", found: { start: 5, end: 9 } }]);
    expect(find("zlute")).toEqual([{ id: "b", category: "input", found: { start: 7, end: 12 } }]);
  });

  it("marks the right place when the label has its accents as marks of their own", () => {
    const label = "řádky a sloupce".normalize("NFD");
    const [hit] = searchSettings([{ id: "d", category: "files", label, texts: [] }], "radky", "cs");
    expect(label.slice(hit?.found?.start, hit?.found?.end)).toBe("řádky".normalize("NFD"));
  });

  it("finds by the other texts, and needs every word somewhere", () => {
    expect(find("built in")).toEqual([{ id: "c", category: "plugins" }]);
    expect(find("bytes  sizes")).toEqual([{ id: "a", category: "appearance", found: { start: 5, end: 10 } }]);
    expect(find("sizes checksum")).toEqual([]);
    expect(find("  ")).toEqual([]);
  });
});

const schema: FormSchema = {
  type: "object",
  properties: {
    key: { type: "string", title: "TMDB key", secret: true },
    language: { type: "string", title: "Language", description: "Of titles", default: "en-US" },
    size: {
      type: "string",
      enum: ["auto", "small"],
      enumTitles: ["Auto", "Small (faster)"],
      default: "auto",
    },
    limit: { type: "integer", title: "Limit" },
  },
};
const stored: PluginSettingsResponseDto = {
  revision: 3,
  schema,
  values: { limit: 5 },
  secrets: { key: true },
};

describe("the rows of a plugin", () => {
  it("keep its keys apart from its settings", () => {
    const { keys, settings } = pluginRows("movies", stored);
    expect(keys).toEqual([{ id: "plugin.movies.key", field: "key", label: "TMDB key", stored: true }]);
    expect(settings.map(({ id, value, control }) => [id, value, control.kind])).toEqual([
      ["plugin.movies.language", "en-US", "text"],
      ["plugin.movies.size", "auto", "choice"],
      ["plugin.movies.limit", "5", "number"],
    ]);
    expect(settings[1]?.control).toMatchObject({
      options: [
        { value: "auto", text: { words: "Auto" } },
        { value: "small", text: { words: "Small (faster)" } },
      ],
    });
  });

  it("send the changed field alone, put an emptied one back, and refuse what is no number", () => {
    expect(pluginSettingChange(stored, "size", "small")).toEqual({ ok: true, values: { size: "small" } });
    expect(pluginSettingChange(stored, "language", "")).toEqual({ ok: true, values: { language: null } });
    expect(pluginSettingChange(stored, "size", "auto")).toEqual({ ok: true, values: {} });
    expect(pluginSettingChange(stored, "limit", "5.5")).toEqual({ ok: false, problem: "integer" });
  });
});
