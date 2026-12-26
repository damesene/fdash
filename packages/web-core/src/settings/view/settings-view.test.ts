import {
  type FormSchema,
  type PluginSettingsResponseDto,
  USER_SETTINGS_DEFAULTS,
  type UserSettingsDto,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { ENABLED_MODULES } from "../../modules/registry.ts";
import { type SettingsTarget, type UserSettingsChange, valuesIn, withChange } from "../settings-sets.ts";
import type { StoredUserSettings } from "../stored-user-settings.ts";
import { USER_SETTING_FIELDS } from "../user-setting-fields.ts";
import {
  appStanding,
  keymapChanges,
  keymapIn,
  pluginRows,
  pluginSettingChange,
  SETTINGS_CATEGORIES,
  SETTINGS_SECTIONS,
  type SettingsSearchEntry,
  searchSettings,
  viewerRows,
} from "./index.ts";

const values = USER_SETTINGS_DEFAULTS;
const rows = SETTINGS_SECTIONS.flatMap((section) => section.rows);
const row = (id: string) => {
  const found = rows.find((one) => one.id === id);
  if (found === undefined) throw new Error(`no row ${id}`);
  return found;
};
const storedWith = (
  settings: Partial<UserSettingsDto>,
  phone: StoredUserSettings["sets"]["phone"] = {},
): StoredUserSettings => ({ revision: 1, settings: { ...values, ...settings }, sets: { phone } });

describe("the rows of the settings", () => {
  it("have every setting of the table and of the modules in one place", () => {
    const ids = rows.map((one) => one.id);
    expect(new Set(ids).size).toBe(ids.length);
    const expected = [
      ...USER_SETTING_FIELDS.map((field) => field.key),
      ...ENABLED_MODULES.settings.map(({ moduleId, key }) => `module.${moduleId}.${key}`),
    ];
    expect(ids).toEqual(expect.arrayContaining(expected));
    const categories = SETTINGS_CATEGORIES.map((category) => category.id);
    for (const section of SETTINGS_SECTIONS) expect(categories).toContain(section.category);
  });

  it("read a value and say what a change of it sends", () => {
    expect(row("theme").read(values)).toBe("system");
    expect(row("theme").change(values, "dark")).toEqual({ theme: "dark" });
    expect(row("theme").change(values, "sepia")).toBeNull();
  });

  it("offer the order of new tabs as one choice", () => {
    const sort = row("defaultSort");
    expect(sort.read(values)).toBe("name-asc");
    expect(sort.change(values, "mtime-desc")).toEqual({ defaultSort: { key: "mtime", dir: "desc" } });
    expect(sort.change(values, "colour-asc")).toBeNull();
  });

  it("set the home folder, and remove it by putting it back", () => {
    const home = row("homeFolder");
    const folder = { rootId: "media", segments: ["Photos"] };
    expect(home.read(values)).toBeNull();
    expect(home.read({ ...values, homeFolder: folder })).toEqual(folder);
    expect(home.change(values, folder)).toEqual({ homeFolder: folder });
    expect(home.change(values, null)).toBeNull();
    expect(home.back(values)).toEqual({ homeFolder: null });
  });

  it("say that the right button applies to the Total Commander mouse only", () => {
    const right = row("rightButton");
    expect(right.applies(values)).toBe(true);
    expect(right.applies({ ...values, mouseSelection: "standard" })).toBe(false);
  });

  it("can all be put back, for the phone too", () => {
    for (const one of rows) {
      const back = one.back(values);
      const own = storedWith({}, withoutNull(back));
      expect(one.isIn(own.sets.phone), one.id).toBe(true);
      expect(one.isIn(withChange(own, "phone", back).sets.phone), one.id).toBe(false);
    }
  });
});

/** A set in which what the change puts back has some value. */
function withoutNull(patch: UserSettingsChange): StoredUserSettings["sets"]["phone"] {
  const { modules, ...fields } = patch;
  const filled = (record: object) => Object.fromEntries(Object.keys(record).map((key) => [key, "own"]));
  return { ...filled(fields), ...(modules === undefined ? {} : { modules: filled(modules) }) };
}

describe("how a setting stands", () => {
  const density = row("density");

  it("is the default until it is changed", () => {
    expect(appStanding(density, storedWith({}), "everywhere")).toEqual({ value: "compact", changed: false });
    expect(appStanding(density, storedWith({}), "phone")).toEqual({ value: "compact", changed: false });
    expect(appStanding(density, storedWith({ density: "comfortable" }), "everywhere")).toEqual({
      value: "comfortable",
      changed: true,
    });
  });

  it("follows Everywhere for the phone, with nothing to put back", () => {
    expect(appStanding(density, storedWith({ density: "comfortable" }), "phone")).toEqual({
      value: "comfortable",
      changed: false,
    });
  });

  it("names the other value on both sides when the phone has its own", () => {
    const stored = storedWith({}, { density: "comfortable" });
    expect(appStanding(density, stored, "phone")).toEqual({
      value: "comfortable",
      changed: true,
      other: { target: "everywhere", value: "compact" },
    });
    expect(appStanding(density, stored, "everywhere")).toEqual({
      value: "compact",
      changed: false,
      other: { target: "phone", value: "comfortable" },
    });
  });
});

describe("the shortcuts of the values shown", () => {
  const stored = storedWith(
    { keymap: { "entry.copy": ["Ctrl+F5"], "entry.move": [] } },
    { keymap: { "entry.copy": ["F9"] } },
  );

  it("start from those of Everywhere for the phone", () => {
    const { base, overrides } = keymapIn(stored, "phone");
    expect(base["entry.copy"]).toEqual(["Ctrl+F5"]);
    expect(base["entry.move"]).toEqual([]);
    expect(overrides).toEqual({ "entry.copy": ["F9"] });
    expect(keymapIn(stored, "everywhere")).toMatchObject({
      overrides: stored.settings.keymap,
      phone: { "entry.copy": ["F9"] },
    });
  });

  it("are changed by the commands that differ, also one that has no keys now", () => {
    const { overrides } = keymapIn(stored, "phone");
    const changes = keymapChanges(overrides, { "entry.move": ["F6"], "folder.create": [] });
    expect(changes).toEqual({ "entry.copy": null, "entry.move": ["F6"], "folder.create": [] });
    expect(withChange(stored, "phone", { keymap: changes }).sets.phone.keymap).toEqual({
      "entry.move": ["F6"],
      "folder.create": [],
    });
    expect(keymapChanges(overrides, overrides)).toEqual({});
  });
});

describe("the viewers chosen for good", () => {
  const query = { plugins: [], input: "fine" as const };
  const stored = storedWith(
    { defaultViewers: { ".log": "text.view" } },
    { defaultViewers: { ".log": "lines.view", ".png": "image.view" } },
  );
  const viewer = (extension: string, target: SettingsTarget) => {
    const found = viewerRows({ ...query, stored, target }).find((one) => one.id === `viewer.${extension}`);
    if (found === undefined) throw new Error(extension);
    return found;
  };

  it("have a row for each extension with one anywhere", () => {
    expect(viewerRows({ ...query, stored: storedWith({}), target: "everywhere" })).toEqual([]);
    expect(viewerRows({ ...query, stored, target: "everywhere" }).map(({ id }) => id)).toEqual([
      "viewer..log",
      "viewer..png",
    ]);
  });

  it("offer no choice for the phone only where Everywhere has none", () => {
    const values = (extension: string, target: SettingsTarget) => {
      const { control } = viewer(extension, target);
      return control.kind === "choice" ? control.options.map((option) => option.value) : [];
    };
    expect(values(".log", "everywhere")).toContain("");
    expect(values(".log", "phone")).not.toContain("");
    expect(values(".png", "phone")).toContain("");
  });

  it("are put back alone, the others stay", () => {
    const log = viewer(".log", "phone");
    const after = withChange(stored, "phone", log.back(valuesIn(stored, "phone")));
    expect(after.sets.phone.defaultViewers).toEqual({ ".png": "image.view" });
    const everywhere = viewer(".log", "everywhere");
    expect(everywhere.back(stored.settings)).toEqual({ defaultViewers: { ".log": null } });
    expect(everywhere.change(stored.settings, "lines.view")).toEqual({
      defaultViewers: { ".log": "lines.view" },
    });
    expect(everywhere.change(stored.settings, "")).toEqual({ defaultViewers: { ".log": null } });
    expect(appStanding(everywhere, stored, "everywhere")).toEqual({
      value: "text.view",
      changed: true,
      other: { target: "phone", value: "lines.view" },
    });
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
  sets: { phone: {} },
  secrets: { key: true },
};

describe("the rows of a plugin", () => {
  it("keep its keys apart from its settings", () => {
    const { keys, settings } = pluginRows("movies", stored, "everywhere");
    expect(keys).toEqual([{ id: "plugin.movies.key", field: "key", label: "TMDB key", stored: true }]);
    expect(settings.map(({ id, standing, control }) => [id, standing.value, control.kind])).toEqual([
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
    expect(pluginSettingChange(stored, "everywhere", "size", "small")).toEqual({
      ok: true,
      values: { size: "small" },
    });
    expect(pluginSettingChange(stored, "everywhere", "language", "")).toEqual({
      ok: true,
      values: { language: null },
    });
    expect(pluginSettingChange(stored, "everywhere", "size", "auto")).toEqual({ ok: true, values: {} });
    expect(pluginSettingChange(stored, "everywhere", "limit", "5.5")).toEqual({
      ok: false,
      problem: "integer",
    });
  });

  it("show and change the values of the phone, an emptied one put back to Everywhere", () => {
    const own = { ...stored, sets: { phone: { limit: 9 } } };
    const [language, , limit] = pluginRows("movies", own, "phone").settings;
    expect(limit?.standing).toEqual({
      value: "9",
      changed: true,
      other: { target: "everywhere", value: "5" },
    });
    expect(language?.standing).toEqual({ value: "en-US", changed: false });
    expect(pluginRows("movies", own, "everywhere").settings[2]?.standing).toEqual({
      value: "5",
      changed: true,
      other: { target: "phone", value: "9" },
    });
    expect(pluginSettingChange(own, "phone", "limit", "9")).toEqual({ ok: true, values: {} });
    expect(pluginSettingChange(own, "phone", "limit", "")).toEqual({ ok: true, values: { limit: null } });
  });
});
