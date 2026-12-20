import { formatPathText, type UserSettingsDto, type VfsPathDto } from "@fdash/contracts";
import { Banner, type FileListColumn, FunctionKeyBar } from "@fdash/ui-kit";
import {
  activeTab,
  BROWSE_COMMANDS,
  buildKeymap,
  CommandRegistry,
  chooseQuestion,
  clickRow,
  DEFAULT_DESKTOP_KEYMAP,
  DEFAULT_TAB_DEFAULTS,
  FILE_COMMANDS,
  type FileContext,
  INITIAL_QUESTION_STATE,
  isActiveJob,
  JOB_COMMANDS,
  type JobsContext,
  nameCollator,
  navigateIn,
  type PanelIndex,
  type Platform,
  type QuestionState,
  type QuickSearchState,
  questionToAsk,
  type TabDefaults,
  type TabLocation,
  typeInQuickSearch,
} from "@fdash/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../features/core-client-context.tsx";
import { errorText, failureText } from "../features/errors/error-text.ts";
import { type FileActionEvents, useFileActions } from "../features/files/use-file-actions.ts";
import { useCoreEvents, useJobActions, useJobs } from "../features/jobs/use-jobs.ts";
import { useKeyboard } from "../features/keyboard/use-keyboard.ts";
import { createFormatters } from "../features/panel/format.ts";
import { resolveTypedPath } from "../features/panel/open-path.ts";
import { listingQueryKey, rootsQueryKey, usePanelView, useRoots } from "../features/panel/use-panel-view.ts";
import { DEFAULT_SETTINGS, useSaveSettings, useSettings } from "../features/settings/use-settings.ts";
import { useWorkspace, type WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { AppHeader } from "./app-header.tsx";
import { FileDialogs } from "./file-action-dialog.tsx";
import { JobsPanel } from "./jobs-panel.tsx";
import { Panel } from "./panel.tsx";
import { SettingsDialog } from "./settings-dialog.tsx";
import { ShareTargetPrompt } from "./share-target-prompt.tsx";

export interface AppShellProps {
  readonly store: WorkspaceStore;
  readonly platform: Platform;
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

/** Function keys shown in the bar; viewing arrives with plugins (M5). */
const FUNCTION_KEYS = [
  { commandId: "entry.rename", labelKey: "functionKeys.rename" },
  { commandId: "entry.view", labelKey: "functionKeys.view" },
  { commandId: "entry.copy", labelKey: "functionKeys.copy" },
  { commandId: "entry.move", labelKey: "functionKeys.move" },
  { commandId: "folder.create", labelKey: "functionKeys.newFolder" },
  { commandId: "entry.delete", labelKey: "functionKeys.delete" },
] as const;

/** What commands see: the file panels and the jobs (one registry for keys, buttons and the drawer). */
type AppContext = FileContext & JobsContext;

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
  const settingsQuery = useSettings();
  const settings: UserSettingsDto = settingsQuery.data?.settings ?? DEFAULT_SETTINGS;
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
    const commands = new CommandRegistry<AppContext>();
    for (const command of [...BROWSE_COMMANDS, ...FILE_COMMANDS, ...JOB_COMMANDS]) commands.register(command);
    return commands;
  }, []);
  const pageSizes = useRef<[number, number]>([20, 20]);
  const [focusTokens, setFocusTokens] = useState<readonly [number, number]>([0, 0]);
  const [quick, setQuick] = useState<(QuickSearchState & { readonly panel: PanelIndex }) | null>(null);
  const [editTokens, setEditTokens] = useState<readonly [number, number]>([0, 0]);
  const quickTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [messages, setMessages] = useState<readonly [string | null, string | null]>([null, null]);
  const [notice, setNotice] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [jobsOpen, setJobsOpen] = useState(false);
  const jobsDrawerId = useId();
  const [questions, setQuestions] = useState<QuestionState>(INITIAL_QUESTION_STATE);
  const connected = useCoreEvents();
  const { jobs, loaded: jobsLoaded } = useJobs();
  const jobActions = useJobActions();
  const activeJobs = jobs.filter(isActiveJob).length;
  const formatters = useMemo(() => createFormatters(settings), [settings]);
  const fileEvents = useMemo(
    (): FileActionEvents => ({
      onStarted: (label) => setNotice(t("jobs.started", { label })),
      onUploading: (count) => setNotice(t("upload.running", { count })),
      onUploaded: ({ uploaded, errors }, total) => {
        const first = errors[0];
        setNotice(
          first === undefined
            ? t("upload.done", { count: uploaded })
            : t("upload.failed", {
                count: total,
                uploaded,
                failed: errors.length,
                message: errorText(t, first.error),
              }),
        );
      },
      onSubmitted: (action) => {
        if (action.kind === "transfer" || action.kind === "delete")
          store.dispatch({ type: "select", names: [], mode: "replace" });
      },
      onAbandoned: () => setNotice(t("fileActions.abandoned")),
    }),
    [t, store],
  );
  // An upload's question about existing names waits while another dialog is open (R-W2).
  const otherDialogOpen = settingsOpen || questionToAsk(jobs, questions) !== undefined;
  const files = useFileActions(platform, fileEvents, otherDialogOpen);

  // The active panel's list takes keyboard focus.
  useEffect(() => {
    setFocusTokens((tokens) =>
      workspace.activePanel === 0 ? [tokens[0] + 1, tokens[1]] : [tokens[0], tokens[1] + 1],
    );
  }, [workspace.activePanel]);

  useEffect(() => platform.applyTheme(settings.theme), [platform, settings.theme]);

  const tabDefaults: TabDefaults = useMemo(
    () => ({
      sort: settings.defaultSort,
      viewMode: settings.defaultViewMode,
      showHidden: settings.showHidden,
    }),
    [settings.defaultSort, settings.defaultViewMode, settings.showHidden],
  );
  // Tabs follow the user's view defaults: the first tabs exist before the settings load (M2-01),
  // and a saved change reaches open tabs too (M2-26); a field changed in a tab stays (M2-27).
  const appliedDefaults = useRef<TabDefaults>(DEFAULT_TAB_DEFAULTS);
  useEffect(() => {
    if (settingsQuery.data === undefined || appliedDefaults.current === tabDefaults) return;
    store.dispatch({ type: "applyTabDefaults", previous: appliedDefaults.current, next: tabDefaults });
    appliedDefaults.current = tabDefaults;
  }, [settingsQuery.data, store, tabDefaults]);

  const focusList = useCallback(
    (panel: PanelIndex) =>
      setFocusTokens((tokens) => (panel === 0 ? [tokens[0] + 1, tokens[1]] : [tokens[0], tokens[1] + 1])),
    [],
  );

  const openFile = useCallback(
    (path: VfsPathDto) => platform.download(client.contentUrl(formatPathText(path), "attachment")),
    [platform, client],
  );

  const context = (): AppContext => ({
    workspace: store.getState(),
    dispatch: store.dispatch,
    newTabId: store.newTabId,
    tabDefaults,
    rowsOf: (panel) => viewsRef.current[panel].rows,
    pageSize: pageSizes.current[store.getState().activePanel],
    openFile,
    refresh: (panel) => {
      const location = activeTab(store.getState(), panel).location;
      void queryClient.invalidateQueries({
        queryKey: location === null ? rootsQueryKey : listingQueryKey(formatPathText(location)),
      });
    },
    editPath: (panel) =>
      setEditTokens((tokens) => (panel === 0 ? [tokens[0] + 1, tokens[1]] : [tokens[0], tokens[1] + 1])),
    isWritable: (path) =>
      path.mount === undefined &&
      roots.some((root) => root.path.rootId === path.rootId && root.capabilities.writable),
    requestAction: files.request,
    uploading: files.uploading !== null || files.uploadAsked,
    jobs,
    toggleJobs: () => setJobsOpen((open) => !open),
    answerJob: (jobId) => {
      const job = jobs.find((known) => known.id === jobId);
      if (job !== undefined) setQuestions((state) => chooseQuestion(state, job));
    },
    runJobAction: (jobId, action) => {
      void jobActions.run(jobId, action).then((error) => {
        if (error !== null) setNotice(t("jobs.actionFailed", { message: errorText(t, error) }));
      });
    },
  });
  const navigation = () => ({
    workspace: store.getState(),
    dispatch: store.dispatch,
    newTabId: store.newTabId,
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
      const previous = quick !== null && quick.panel === panel ? quick : null;
      const next = typeInQuickSearch(previous, text, rows, activeTab(state).cursor, collator);
      if (next.cursor !== null) store.dispatch({ type: "setCursor", name: next.cursor });
      setQuick({ ...next.state, panel });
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
      const tab = activeTab(store.getState(), panel);
      for (const action of clickRow(tab, viewsRef.current[panel].rows, index, modifiers))
        store.dispatch(action);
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
      navigateIn(navigation(), panel, location);
      focusList(panel);
    },
    onSubmitPath: (text: string) => {
      void resolveTypedPath(client, text).then((result) => {
        if (!result.ok) return setMessage(panel, errorText(t, result.error));
        if (result.value === null) return setMessage(panel, t("panel.pathNotFolder", { path: text }));
        navigateIn(navigation(), panel, result.value);
        focusList(panel);
      });
    },
    onPathDone: () => focusList(panel),
    onDownloadCurrent: () => {
      const location = activeTab(store.getState(), panel).location;
      if (location !== null) openFile(location);
    },
  });

  const commandContext = context();
  return (
    <div className="fd-shell">
      <AppHeader
        notice={
          notice ??
          (settingsQuery.isError
            ? t("settings.loadFailed", { message: failureText(t, settingsQuery.error) })
            : keymap.invalid.length > 0
              ? t("settings.invalidKeys", {
                  keys: keymap.invalid.map(({ commandId, chord }) => `${chord} (${commandId})`).join(", "),
                })
              : null)
        }
        connected={connected}
        canUpload={registry.isEnabled("file.upload", commandContext)}
        onUpload={() => run("file.upload")}
        activeJobs={activeJobs}
        jobsOpen={jobsOpen}
        jobsDrawerId={jobsDrawerId}
        onToggleJobs={() => run("jobs.toggle")}
        settingsDisabled={settingsQuery.isError}
        onSettings={() => setSettingsOpen(true)}
      />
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
            editToken={editTokens[panel]}
            {...panelHandlers(panel)}
          />
        ))}
      </main>
      <JobsPanel
        jobs={jobs}
        loaded={jobsLoaded}
        open={jobsOpen}
        drawerId={jobsDrawerId}
        roots={roots}
        formats={formatters}
        questions={questions}
        onQuestions={setQuestions}
        isEnabled={(commandId, jobId) =>
          registry.isEnabled(commandId, { ...commandContext, targetJobId: jobId })
        }
        onCommand={(commandId, jobId) =>
          void registry.execute(commandId, { ...contextRef.current(), targetJobId: jobId })
        }
        onNotice={setNotice}
      />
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
      <FileDialogs files={files} defaultPolicy={settings.defaultConflictPolicy} />
      {/* Files shared by another app (PWA); the folder picker replaces the temporary prompt (M4). */}
      <ShareTargetPrompt
        source={platform.sharedFiles}
        upload={files.upload}
        folder={activeTab(workspace).location}
        isWritable={commandContext.isWritable}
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
              onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) })),
            })
          }
        />
      ) : null}
    </div>
  );
}
