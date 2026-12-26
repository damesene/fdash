import type { PluginDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import type { TextRange } from "@fdash-app/ui-kit";
import {
  type PluginRows,
  pluginActions,
  pluginRows,
  SETTINGS_CATEGORIES,
  SETTINGS_SECTIONS,
  type SettingRowModel,
  type SettingsCategoryId,
  type SettingsSearchEntry,
  type ShortcutCommand,
  searchSettings,
} from "@fdash-app/web-core";
import { useQueries } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useDeferredValue, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../../features/core-client-context.tsx";
import { pluginSettingsQuery } from "../../features/plugins/plugin-settings-query.ts";
import { settingText } from "./setting-item.tsx";

type Marks = ReadonlyMap<string, TextRange | undefined>;

/** What the search found, each kind by its own ids, with the part of the name to mark. */
export interface SettingsFound {
  readonly count: number;
  readonly counts: ReadonlyMap<SettingsCategoryId, number>;
  /** Categories found by their own name. */
  readonly pages: Marks;
  readonly rows: Marks;
  readonly commands: Marks;
  readonly plugins: Marks;
  /** The plugins with a setting or key among `rows`. */
  readonly pluginsWithRows: ReadonlySet<string>;
}

export interface SettingsSearchSources {
  readonly commands: readonly ShortcutCommand[];
  readonly chordsOf: (commandId: string) => readonly string[];
  readonly plugins: readonly PluginDto[];
  readonly examples: Readonly<Record<string, string>>;
}

/** What the user searches for in the settings, their categories, the commands and the plugins; `null` while the field is empty. */
export function useSettingsSearch(query: string, sources: SettingsSearchSources): SettingsFound | null {
  const { t, i18n } = useTranslation();
  const client = useCoreClient();
  const searching = query.trim() !== "";
  const { plugins } = sources;
  // The settings of the plugins are read when something is searched for, not with every opening of the window.
  const withSettings = useMemo(() => plugins.filter((plugin) => pluginActions(plugin).settings), [plugins]);
  const stored = useQueries({
    queries: withSettings.map((plugin) => ({
      ...pluginSettingsQuery(client, plugin.id),
      enabled: searching,
    })),
    combine: valuesOf,
  });
  const wanted = useDeferredValue(query);
  return useMemo(() => {
    if (!searching) return null;
    const ofPlugins = withSettings.flatMap((plugin, index) => {
      const settings = stored[index];
      return settings === undefined ? [] : [{ plugin, rows: pluginRows(plugin.id, settings, "everywhere") }];
    });
    const entries = [...appEntries(t, sources), ...pluginEntries(t, plugins, ofPlugins)];
    return found(searchSettings(entries, wanted, i18n.language), ofPlugins);
  }, [searching, wanted, t, i18n.language, sources, plugins, withSettings, stored]);
}

const valuesOf = (results: readonly { readonly data: PluginSettingsResponseDto | undefined }[]) =>
  results.map((result) => result.data);

const PAGE = "page:";
const COMMAND = "command:";
const PLUGIN = "plugin:";

function rowTexts(t: TFunction, row: SettingRowModel, examples: Readonly<Record<string, string>>): string[] {
  const options = "options" in row.control ? row.control.options : [];
  return [row.description, ...options.map((option) => option.text)].flatMap((text) =>
    text === undefined ? [] : [settingText(t, text, examples)],
  );
}

const withRows = new Set<SettingsCategoryId>(SETTINGS_SECTIONS.map((section) => section.category));

function appEntries(
  t: TFunction,
  { commands, chordsOf, examples }: SettingsSearchSources,
): SettingsSearchEntry[] {
  const titleOf = new Map<string, string>(SETTINGS_CATEGORIES.map(({ id, titleKey }) => [id, t(titleKey)]));
  return [
    // A category with settings is found through them.
    ...SETTINGS_CATEGORIES.filter(({ id }) => !withRows.has(id)).map(({ id, titleKey, hintKey }) => ({
      id: `${PAGE}${id}`,
      category: id,
      label: t(titleKey),
      texts: [t(hintKey)],
    })),
    ...SETTINGS_SECTIONS.flatMap(({ category, titleKey, rows }) =>
      rows.map((row) => ({
        id: row.id,
        category,
        label: settingText(t, row.label, examples),
        texts: [...rowTexts(t, row, examples), t(titleKey), titleOf.get(category) ?? ""],
      })),
    ),
    ...commands.map(({ id, title }) => ({
      id: `${COMMAND}${id}`,
      category: "shortcuts" as const,
      label: title,
      texts: chordsOf(id),
    })),
  ];
}

function pluginEntries(
  t: TFunction,
  plugins: readonly PluginDto[],
  withRows: readonly { readonly plugin: PluginDto; readonly rows: PluginRows }[],
): SettingsSearchEntry[] {
  const category = "plugins" as const;
  return [
    ...plugins.map(({ id, name, description, source }) => ({
      ...{ id: `${PLUGIN}${id}`, category, label: name },
      texts: [
        ...(description === undefined ? [] : [description]),
        ...(source === "builtin" ? [t("plugins.builtin")] : []),
      ],
    })),
    ...withRows.flatMap(({ plugin, rows }) => [
      ...rows.keys.map(({ id, label, description }) => ({
        ...{ id, category, label },
        texts: [plugin.name, t("plugins.keys"), ...(description === undefined ? [] : [description])],
      })),
      ...rows.settings.map((row) => ({
        ...{ id: row.id, category, label: settingText(t, row.label) },
        texts: [plugin.name, ...rowTexts(t, row, {})],
      })),
    ]),
  ];
}

function found(
  hits: ReturnType<typeof searchSettings>,
  withRows: readonly { readonly plugin: PluginDto; readonly rows: PluginRows }[],
): SettingsFound {
  const counts = new Map<SettingsCategoryId, number>();
  for (const { category } of hits) counts.set(category, (counts.get(category) ?? 0) + 1);
  const all = new Map(hits.map((hit) => [hit.id, hit.found]));
  const of = (prefix: string): Marks =>
    new Map(
      [...all].flatMap(([id, mark]) => (id.startsWith(prefix) ? [[id.slice(prefix.length), mark]] : [])),
    );
  const pluginsWithRows = withRows
    .filter(({ rows }) => [...rows.keys, ...rows.settings].some((row) => all.has(row.id)))
    .map(({ plugin }) => plugin.id);
  return {
    ...{ count: hits.length, counts, rows: all },
    ...{ pages: of(PAGE), commands: of(COMMAND), plugins: of(PLUGIN) },
    pluginsWithRows: new Set(pluginsWithRows),
  };
}
