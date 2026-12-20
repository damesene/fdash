import { formatPathText, type UserSettingsDto, type VfsPathDto } from "@fdash/contracts";
import { Banner, type FileListColumn, FunctionKeyBar } from "@fdash/ui-kit";
import {
  activeTab,
  BROWSE_COMMANDS,
  type BrowseContext,
  buildKeymap,
  CommandRegistry,
  DEFAULT_DESKTOP_KEYMAP,
  indexOfName,
  nameCollator,
  type PanelIndex,
  type Platform,
  quickSearch,
  rangeNames,
  type TabLocation,
} from "@fdash/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../features/core-client-context.tsx";
import { useKeyboard } from "../features/keyboard/use-keyboard.ts";
import { resolveTypedPath } from "../features/panel/open-path.ts";
import { listingQueryKey, rootsQueryKey, usePanelView, useRoots } from "../features/panel/use-panel-view.ts";
import { DEFAULT_SETTINGS, useSaveSettings, useSettings } from "../features/settings/use-settings.ts";
import { useWorkspace, type WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { Panel } from "./panel.tsx";
import { SettingsDialog } from "./settings-dialog.tsx";

export interface AppShellProps {
  readonly store: WorkspaceStore;
  readonly platform: Platform;
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

/** Function keys shown in the bar; the commands arrive with jobs (M3) and plugins (M5). */
const FUNCTION_KEYS = [
  { commandId: "entry.rename", labelKey: "functionKeys.rename" },
  { commandId: "entry.view", labelKey: "functionKeys.view" },
  { commandId: "entry.copy", labelKey: "functionKeys.copy" },
  { commandId: "entry.move", labelKey: "functionKeys.move" },
  { commandId: "folder.create", labelKey: "functionKeys.newFolder" },
  { commandId: "entry.delete", labelKey: "functionKeys.delete" },
] as const;

/** How long quick search keeps collecting typed letters. */
const QUICK_SEARCH_IDLE_MS = 1500;

/**
 * The desktop layout (brief 11.6): two panels, the function-key bar and the settings dialog. It
 * wires features to ui-kit components; behaviour lives in web-core commands.
 */
export function AppShell({ store, platform, reloadSuggested, onReload }: AppShellProps) {
  const { t, i18n } = useTranslation();
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const workspace = useWorkspace(store);
  const settings: UserSettingsDto = useSettings().data?.settings ?? DEFAULT_SETTINGS;
  const save = useSaveSettings();
  const roots = useRoots().data ?? [];
  const collator = useMemo(() => nameCollator(i18n.language), [i18n.language]);
  const views = [
    usePanelView(activeTab(workspace, 0), collator),
    usePanelView(activeTab(workspace, 1), collator),
  ] as const;
  const viewsRef = useRef(views);
  viewsRef.current = views;
  const keymap = useMemo(() => buildKeymap(DEFAULT_DESKTOP_KEYMAP, settings.keymap), [settings.keymap]);
  const registry = useMemo(() => {
    const commands = new CommandRegistry<BrowseContext>();
    for (const command of BROWSE_COMMANDS) commands.register(command);
    return commands;
  }, []);
  const pageSizes = useRef<[number, number]>([20, 20]);
  const [focusTokens, setFocusTokens] = useState<readonly [number, number]>([0, 0]);
  const [quick, setQuick] = useState<{ readonly panel: PanelIndex; readonly query: string } | null>(null);
  const quickTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [messages, setMessages] = useState<readonly [string | null, string | null]>([null, null]);
  const [notice, setNotice] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // The active panel's list takes keyboard focus.
  useEffect(() => {
    setFocusTokens((tokens) =>
      workspace.activePanel === 0 ? [tokens[0] + 1, tokens[1]] : [tokens[0], tokens[1] + 1],
    );
  }, [workspace.activePanel]);

  useEffect(() => platform.applyTheme(settings.theme), [platform, settings.theme]);

  const openFile = useCallback(
    (path: VfsPathDto) => platform.download(client.contentUrl(formatPathText(path), "attachment")),
    [platform, client],
  );

  const context = (): BrowseContext => ({
    workspace: store.getState(),
    dispatch: store.dispatch,
    newTabId: store.newTabId,
    tabDefaults: {
      sort: settings.defaultSort,
      viewMode: settings.defaultViewMode,
      showHidden: settings.showHidden,
    },
    rowsOf: (panel) => viewsRef.current[panel].rows,
    pageSize: pageSizes.current[store.getState().activePanel],
    openFile,
    refresh: (panel) => {
      const location = activeTab(store.getState(), panel).location;
      void queryClient.invalidateQueries({
        queryKey: location === null ? rootsQueryKey : listingQueryKey(formatPathText(location)),
      });
    },
  });
  const contextRef = useRef(context);
  contextRef.current = context;

  const run = useCallback(
    (commandId: string) => {
      setQuick(null);
      setMessages([null, null]);
      void registry.execute(commandId, contextRef.current());
    },
    [registry],
  );

  const type = useCallback(
    (text: string) => {
      const state = store.getState();
      const panel = state.activePanel;
      const rows = viewsRef.current[panel].rows;
      const cursor = indexOfName(rows, activeTab(state).cursor);
      const continuing = quick !== null && quick.panel === panel;
      const query = (continuing ? quick.query : "") + text;
      // A new search starts after the cursor; a longer query may stay on the current row.
      const found = quickSearch(rows, query, continuing ? Math.max(0, cursor) : cursor + 1, collator);
      if (found !== null) store.dispatch({ type: "setCursor", name: found });
      setQuick({ panel, query });
      clearTimeout(quickTimer.current);
      quickTimer.current = setTimeout(() => setQuick(null), QUICK_SEARCH_IDLE_MS);
    },
    [store, quick, collator],
  );

  useKeyboard({ platform, keymap, run, onType: type });

  const setMessage = (panel: PanelIndex, message: string | null) =>
    setMessages((current) => (panel === 0 ? [message, current[1]] : [current[0], message]));

  const panelHandlers = (panel: PanelIndex) => ({
    onFocus: () => store.dispatch({ type: "focusPanel", panel }),
    onPageSize: (rows: number) => {
      pageSizes.current[panel] = rows;
    },
    onRowClick: (index: number, modifiers: { readonly toggle: boolean; readonly range: boolean }) => {
      store.dispatch({ type: "focusPanel", panel });
      const rows = viewsRef.current[panel].rows;
      const row = rows[index];
      if (row === undefined) return;
      const tab = activeTab(store.getState(), panel);
      if (tab.location !== null) {
        if (modifiers.range) {
          store.dispatch({ type: "select", names: rangeNames(rows, tab.cursor, row.name), mode: "replace" });
        } else {
          store.dispatch({
            type: "select",
            names: [row.name],
            mode: modifiers.toggle ? "toggle" : "replace",
          });
        }
      }
      store.dispatch({ type: "setCursor", name: row.name });
    },
    onRowOpen: (index: number) => {
      const row = viewsRef.current[panel].rows[index];
      if (row === undefined) return;
      store.dispatch({ type: "focusPanel", panel });
      store.dispatch({ type: "setCursor", name: row.name });
      run("entry.open");
    },
    onSort: (column: FileListColumn) => {
      store.dispatch({ type: "focusPanel", panel });
      run(`view.sortBy.${column}`);
    },
    onActivateTab: (tabId: string) => store.dispatch({ type: "activateTab", tabId }),
    onNewTab: () => {
      store.dispatch({ type: "focusPanel", panel });
      run("tab.new");
    },
    onNavigate: (location: TabLocation) => {
      store.dispatch({ type: "focusPanel", panel });
      store.dispatch({ type: "navigate", location });
    },
    onSubmitPath: (text: string) => {
      void resolveTypedPath(client, text).then((result) => {
        if (!result.ok) return setMessage(panel, result.error.message);
        if (result.value === null) return setMessage(panel, t("panel.pathNotFolder", { path: text }));
        store.dispatch({ type: "focusPanel", panel });
        store.dispatch({ type: "navigate", location: result.value });
      });
    },
    onDownloadCurrent: () => {
      const location = activeTab(store.getState(), panel).location;
      if (location !== null) openFile(location);
    },
  });

  const commandContext = context();
  return (
    <div className="fd-shell">
      <header className="fd-header">
        <h1>{t("app.title")}</h1>
        <p className="fd-notice" role="status">
          {notice}
        </p>
        <button type="button" onClick={() => setSettingsOpen(true)}>
          {t("app.settings")}
        </button>
      </header>
      {reloadSuggested ? (
        <Banner message={t("app.reloadMessage")} actionLabel={t("app.reload")} onAction={onReload} />
      ) : null}
      <main className="fd-panels">
        {([0, 1] as const).map((panel) => (
          <Panel
            key={panel}
            index={panel}
            panel={workspace.panels[panel]}
            active={workspace.activePanel === panel}
            view={views[panel]}
            roots={roots}
            formats={settings}
            quickSearch={quick?.panel === panel ? quick.query : null}
            focusToken={focusTokens[panel]}
            message={messages[panel]}
            {...panelHandlers(panel)}
          />
        ))}
      </main>
      <FunctionKeyBar
        label={t("functionKeys.label")}
        keys={FUNCTION_KEYS.map(({ commandId, labelKey }) => ({
          commandId,
          key: keymap.chordsOf(commandId)[0] ?? "",
          label: t(labelKey),
          enabled: registry.isEnabled(commandId, commandContext),
        }))}
        onRun={run}
      />
      {settingsOpen ? (
        <SettingsDialog
          settings={settings}
          saving={save.isPending}
          onClose={() => setSettingsOpen(false)}
          onSave={(patch) =>
            save.mutate(patch, {
              onSuccess: ({ outcome }) => {
                setSettingsOpen(false);
                setNotice(outcome === "saved" ? t("settings.saved") : t("settings.conflictRetried"));
              },
              onError: (error) => setNotice(t("settings.failed", { message: error.message })),
            })
          }
        />
      ) : null}
    </div>
  );
}
