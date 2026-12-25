import type { RootDto, UserSettingsDto } from "@fdash-app/contracts";
import {
  Button,
  Icon,
  SettingsFrame,
  type SettingsFrameItem,
  type SettingsFramePage,
} from "@fdash-app/ui-kit";
import {
  type DeviceSettings,
  type InputMode,
  type Keymap,
  restartAttention,
  SETTINGS_CATEGORIES,
  type SettingsCategoryId,
  type ShortcutCommand,
  type UploadFile,
} from "@fdash-app/web-core";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAboutVersions } from "../../features/about/use-about.ts";
import type { useFolderPicker } from "../../features/folder-picker/use-folder-picker.ts";
import type { Formatters } from "../../features/panel/format.ts";
import type { PostMessage } from "../../features/shell/use-status-messages.ts";
import type { Modules } from "../../modules/index.ts";
import { AboutContent } from "../about-content.tsx";
import { ActionBarPage, type ActionBarPageProps } from "./action-bar-page.tsx";
import { AppSettingRows } from "./app-setting-rows.tsx";
import { FileTypesPage } from "./file-types-page.tsx";
import { PluginSwitch } from "./plugin-entry.tsx";
import { PluginPage } from "./plugin-page.tsx";
import { PluginQuestions, PluginsPage, type PluginsPageModules } from "./plugins-page.tsx";
import { RestartNotice } from "./restart-notice.tsx";
import { SearchResults } from "./search-results.tsx";
import { ShortcutsPage } from "./shortcuts-page.tsx";
import { useAppSettings } from "./use-app-settings.ts";
import { usePluginsPage } from "./use-plugins-page.ts";
import { useSettingsSaver } from "./use-settings-saver.ts";
import { useSettingsSearch } from "./use-settings-search.ts";

export interface SettingsWindowProps {
  readonly onClose: () => void;
  readonly settings: UserSettingsDto;
  readonly deviceSettings: DeviceSettings;
  readonly onDeviceSettings: (settings: DeviceSettings) => void;
  /** Every command with its translated title, and the keys it has now. */
  readonly commands: readonly ShortcutCommand[];
  readonly keymap: Pick<Keymap, "chordsOf">;
  readonly actionBar: Omit<ActionBarPageProps, "onSave">;
  readonly input: InputMode;
  readonly roots: readonly RootDto[];
  readonly pickFolder: ReturnType<typeof useFolderPicker>["pick"];
  /** Lets the user choose the package to install (`Platform.pickFiles`). */
  readonly pickFiles: () => Promise<readonly UploadFile[]>;
  readonly notify: PostMessage;
  readonly modules: PluginsPageModules & Pick<Modules, "fileTypesSections">;
  readonly formats: Formatters;
  readonly desktopVersion?: string | undefined;
}

/** Where a failure of a page without rows of its own is told: in the strip. */
const STRIP = "strip";

/**
 * The settings (docs/progress/settings-plan.md): a window that never changes its size, with categories, a search over
 * everything, and one page at a time. Every change is saved at once. What there is to set is web-core's
 * (`settings/view`); this draws it.
 */
export function SettingsWindow(props: SettingsWindowProps) {
  const { t } = useTranslation();
  const { commands, keymap, formats, modules, notify } = props;
  const [category, setCategory] = useState<SettingsCategoryId>("appearance");
  const [pluginId, setPluginId] = useState<string | null>(null);
  // Where the window is one column wide: whether it shows the page or the list.
  const [onPage, setOnPage] = useState(false);
  const [query, setQuery] = useState("");
  const [opened] = useState(() => Date.now());
  const saver = useSettingsSaver(notify);
  const settings = useAppSettings(
    props.settings,
    props.deviceSettings,
    props.onDeviceSettings,
    saver,
    notify,
  );
  const plugins = usePluginsPage(props.pickFiles, notify);
  const examples = useMemo(() => ({ date: formats.date(opened) }), [formats, opened]);
  const sources = useMemo(
    () => ({ commands, chordsOf: keymap.chordsOf, plugins: plugins.plugins, examples }),
    [commands, keymap, plugins.plugins, examples],
  );
  const found = useSettingsSearch(query, sources);

  const open = (to: SettingsCategoryId, plugin: string | null = null) => {
    setCategory(to);
    setPluginId(plugin);
    setOnPage(true);
    setQuery("");
  };
  const plugin = category === "plugins" ? plugins.plugins.find((one) => one.id === pluginId) : undefined;
  const rows = {
    ...{ settings, saver, examples },
    ...{ roots: props.roots, pickFolder: props.pickFolder },
  };
  const shortcuts = {
    commands,
    keymap: props.settings.keymap,
    onSave: (bindings: Record<string, string[]>) => settings.save(STRIP, { keymap: bindings }),
  };

  const pageOf = (): SettingsFramePage => {
    if (found !== null) {
      return {
        id: "search",
        title: t("settings.results", { query: query.trim() }),
        subtitle: t("settings.resultCount", { count: found.count }),
        content: (
          <SearchResults
            {...{ found, rows, shortcuts, plugins, modules, formats }}
            onOpen={(to, one) => open(to, one)}
          />
        ),
      };
    }
    if (plugin !== undefined) {
      const parts = modules.installedPlugin({ plugin, plugins: plugins.plugins, formats });
      return {
        id: `plugin ${plugin.id}`,
        title: plugin.name,
        ...(plugin.description === undefined ? {} : { subtitle: plugin.description }),
        back: { label: t("plugins.back"), onBack: () => setPluginId(null) },
        end: <PluginSwitch plugin={plugin} admin={plugins.admin} />,
        content: <PluginPage {...{ plugin, parts, saver }} page={plugins} />,
      };
    }
    const shown = SETTINGS_CATEGORIES.find(({ id }) => id === category);
    const page = { id: category, title: t(shown?.titleKey ?? ""), subtitle: t(shown?.hintKey ?? "") };
    switch (category) {
      case "shortcuts":
        return { ...page, content: <ShortcutsPage {...shortcuts} /> };
      case "actionBar":
        return {
          ...page,
          content: (
            <ActionBarPage {...props.actionBar} onSave={(actionBar) => settings.save(STRIP, { actionBar })} />
          ),
        };
      case "fileTypes":
        return {
          ...page,
          content: <FileTypesPage input={props.input} sections={modules.fileTypesSections()} />,
        };
      case "about":
        return {
          ...page,
          content: (
            <div className="pt-4">
              <AboutContent desktopVersion={props.desktopVersion} />
            </div>
          ),
        };
      case "plugins":
        return {
          ...page,
          subtitle: modules.pluginsSubtitles({ plugins: plugins.plugins, formats }) ?? page.subtitle,
          end: (
            <Button onClick={plugins.install} disabled={plugins.admin.uploading}>
              {plugins.admin.uploading ? t("plugins.install.uploading") : t("plugins.install.open")}
            </Button>
          ),
          content: (
            <PluginsPage {...{ modules, formats }} page={plugins} onOpen={(id) => open("plugins", id)} />
          ),
        };
      case "appearance":
      case "files":
      case "input":
        return { ...page, content: <AppSettingRows {...rows} category={category} /> };
    }
  };

  const versions = useAboutVersions();
  const hints: Partial<Record<SettingsCategoryId, string>> = {
    plugins: [
      t("plugins.installedCount", { count: plugins.plugins.length }),
      ...(plugins.offers.updates.length === 0
        ? []
        : [t("plugins.updateCount", { count: plugins.offers.updates.length })]),
    ].join(", "),
    ...(versions.core === undefined ? {} : { about: t("plugins.version", { version: versions.core }) }),
  };
  const attention = restartAttention(plugins.restart)
    ? t("plugins.restart.notice")
    : plugins.offers.updates.length > 0
      ? t("plugins.updateCount", { count: plugins.offers.updates.length })
      : undefined;
  const items = SETTINGS_CATEGORIES.map((one): SettingsFrameItem => {
    const count = found?.counts.get(one.id);
    return {
      id: one.id,
      label: t(one.titleKey),
      hint: hints[one.id] ?? t(one.hintKey),
      icon: one.icon,
      ...("separated" in one ? { separated: true } : {}),
      ...(count === undefined ? {} : { found: { count, label: t("settings.resultCount", { count }) } }),
      ...(one.id === "plugins" ? { attention } : {}),
    };
  });
  const problem = saver.problemOf(STRIP);
  const onPlugins = category === "plugins" && found === null && restartAttention(plugins.restart);

  return (
    <>
      <SettingsFrame
        title={t("settings.title")}
        onClose={props.onClose}
        closeLabel={t("settings.close")}
        search={{
          label: t("settings.search"),
          value: query,
          onChange: setQuery,
          clearLabel: t("settings.searchClear"),
          shortcut: "Ctrl+F",
        }}
        navLabel={t("settings.nav")}
        items={items}
        current={category}
        onSelect={(id) => {
          const chosen = SETTINGS_CATEGORIES.find((one) => one.id === id);
          if (chosen !== undefined) open(chosen.id);
        }}
        pageOpen={onPage}
        list={{ label: t("settings.back"), onShow: () => setOnPage(false) }}
        page={pageOf()}
        status={<SaveStatus status={saver.status} />}
        notice={
          problem !== undefined ? (
            <StripProblem text={problem.text} onRetry={problem.retry} />
          ) : onPlugins ? (
            <RestartNotice restart={plugins.restart} restartActions={plugins.restartActions} />
          ) : null
        }
      />
      <PluginQuestions page={plugins} modules={modules} formats={formats} />
    </>
  );
}

function SaveStatus({
  status,
}: {
  readonly status: ReturnType<typeof useSettingsSaver>["status"];
}): ReactNode {
  const { t } = useTranslation();
  switch (status) {
    case "idle":
      return t("settings.atOnce");
    case "saving":
      return t("settings.savingNow");
    case "failed":
      return <span className="text-danger">{t("settings.notSaved")}</span>;
    case "saved":
      return (
        <span className="flex items-center gap-1.5">
          <Icon name="done" className="size-(--fd-icon-size)" />
          {t("settings.savedNow")}
        </span>
      );
  }
}

function StripProblem({
  text,
  onRetry,
}: {
  readonly text: string;
  readonly onRetry: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex min-w-0 flex-1 items-center gap-2 text-danger">
      <span className="min-w-0 flex-1 leading-tight">{text}</span>
      {onRetry === undefined ? null : (
        <Button size="sm" onClick={onRetry}>
          {t("settings.retry")}
        </Button>
      )}
    </div>
  );
}
