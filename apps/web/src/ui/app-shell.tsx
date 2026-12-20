import { formatPathText, type UserSettingsDto, type VfsPathDto } from "@fdash/contracts";
import { ActionBar, Banner, ClipboardBar, FunctionKeyBar } from "@fdash/ui-kit";
import {
  activeTab,
  BROWSE_COMMANDS,
  buildKeymap,
  CLIPBOARD_COMMANDS,
  CommandRegistry,
  type CoreClientError,
  canSwipeTabs,
  chooseQuestion,
  clipboardDrafts,
  DEFAULT_DESKTOP_KEYMAP,
  DEFAULT_TAB_DEFAULTS,
  type DeviceSettingsStore,
  FILE_COMMANDS,
  INITIAL_PAGER_VIEW,
  INITIAL_QUESTION_STATE,
  inSelectionMode,
  isActiveJob,
  JOB_COMMANDS,
  nameCollator,
  navigateIn,
  type PagerView,
  type PanelIndex,
  type Platform,
  type QuestionState,
  type QuickSearchState,
  questionToAsk,
  type Row,
  shownTabId,
  snapToPage,
  TAB_MENU_COMMANDS,
  type TabDefaults,
  type TabLocation,
  tabSetOf,
  typeInQuickSearch,
} from "@fdash/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type DraftChoiceRequest, useClipboard } from "../features/clipboard/use-clipboard.ts";
import { useCoreClient } from "../features/core-client-context.tsx";
import { DragLayer } from "../features/drag/drag-layer.tsx";
import { errorText, failureText } from "../features/errors/error-text.ts";
import { type FileActionEvents, useFileActions } from "../features/files/use-file-actions.ts";
import { useFolderPicker } from "../features/folder-picker/use-folder-picker.ts";
import { useCoreEvents, useJobActions, useJobs } from "../features/jobs/use-jobs.ts";
import { useKeyboard } from "../features/keyboard/use-keyboard.ts";
import { useLayout } from "../features/layout/use-layout.ts";
import { createFormatters } from "../features/panel/format.ts";
import { resolveTypedPath } from "../features/panel/open-path.ts";
import { listingQueryKey, rootsQueryKey, usePanelView, useRoots } from "../features/panel/use-panel-view.ts";
import { DEFAULT_SETTINGS, useSaveSettings, useSettings } from "../features/settings/use-settings.ts";
import { useShareTarget } from "../features/share/use-share-target.ts";
import { useBookmarks, useTabSets, useUserDataActions } from "../features/user-data/use-user-data.ts";
import { useWorkspace, type WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { AppHeader } from "./app-header.tsx";
import { type AppContext, actionBarButtons, draftTitle, type ShellMenu } from "./app-shell-parts.ts";
import { JobsPanel } from "./jobs-panel.tsx";
import { Panel } from "./panel.tsx";
import { ShellDialogs } from "./shell-dialogs.tsx";
import { SingleLayout } from "./single-layout.tsx";
import { HAPTIC_MS, useListEvents } from "./use-list-events.ts";

export interface AppShellProps {
  readonly store: WorkspaceStore;
  readonly platform: Platform;
  readonly deviceSettings: DeviceSettingsStore;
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

/** How long quick search keeps collecting typed letters. */
const QUICK_SEARCH_IDLE_MS = 1500;

/**
 * The app shell: header, clipboard bar, the dual layout (two panels and the function-key bar,
 * brief 11.6) or the single layout (paged tabs and the action bar, brief 11.7) as the layout
 * policy decides, the jobs drawer and the dialogs. It wires features to ui-kit components;
 * behaviour lives in web-core commands, and switching layouts keeps the workspace model as it is.
 */
export function AppShell({ store, platform, deviceSettings, reloadSuggested, onReload }: AppShellProps) {
  const { t, i18n } = useTranslation();
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const workspace = useWorkspace(store);
  const shape = useLayout(deviceSettings, platform);
  const layout = shape.layout ?? "dual";
  const settingsQuery = useSettings();
  const settings: UserSettingsDto = settingsQuery.data?.settings ?? DEFAULT_SETTINGS;
  const save = useSaveSettings();
  const roots = useRoots().data ?? [];
  const tabSets = useTabSets();
  const bookmarks = useBookmarks();
  const userData = useUserDataActions();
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
    for (const command of [
      ...BROWSE_COMMANDS,
      ...FILE_COMMANDS,
      ...JOB_COMMANDS,
      ...CLIPBOARD_COMMANDS,
      ...TAB_MENU_COMMANDS,
    ])
      commands.register(command);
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
  const [menu, setMenu] = useState<ShellMenu | null>(null);
  const [savingTabSet, setSavingTabSet] = useState<{ busy: boolean; error: string | null } | null>(null);
  const [pagerView, setPagerView] = useState<PagerView>(INITIAL_PAGER_VIEW);
  const [dragging, setDragging] = useState(false);
  const jobsDrawerId = useId();
  const [questions, setQuestions] = useState<QuestionState>(INITIAL_QUESTION_STATE);
  const connected = useCoreEvents();
  const { jobs, loaded: jobsLoaded } = useJobs();
  const jobActions = useJobActions();
  const activeJobs = jobs.filter(isActiveJob).length;
  const drafts = clipboardDrafts(jobs);
  const formatters = useMemo(() => createFormatters(settings), [settings]);
  const picker = useFolderPicker();
  const clearSelection = useCallback(
    () => store.dispatch({ type: "select", names: [], mode: "replace" }),
    [store],
  );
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
        if (action.kind === "transfer" || action.kind === "delete" || action.kind === "drop")
          clearSelection();
      },
      onAbandoned: () => setNotice(t("fileActions.abandoned")),
    }),
    [t, clearSelection],
  );
  const clipboard = useClipboard({
    onStored: (mode, count) => {
      clearSelection();
      setNotice(t(mode === "copy" ? "clipboard.copied" : "clipboard.cut", { count }));
    },
    onPasted: (label) => setNotice(t("jobs.started", { label })),
    onFailed: (error) => setNotice(t("clipboard.failed", { message: errorText(t, error) })),
  });
  // An upload's question about existing names waits while another dialog is open (R-W2).
  const otherDialogOpen =
    settingsOpen ||
    questionToAsk(jobs, questions) !== undefined ||
    menu !== null ||
    picker.request !== null ||
    clipboard.choice !== null ||
    savingTabSet !== null;
  const files = useFileActions(platform, fileEvents, otherDialogOpen);

  // The active panel's list takes keyboard focus.
  useEffect(() => {
    setFocusTokens((tokens) =>
      workspace.activePanel === 0 ? [tokens[0] + 1, tokens[1]] : [tokens[0], tokens[1] + 1],
    );
  }, [workspace.activePanel]);

  useEffect(() => platform.applyTheme(settings.theme), [platform, settings.theme]);

  // The "Bookmarks" page gives way when another tab is shown (keys, the strip).
  const shownId = shownTabId(workspace);
  useEffect(() => {
    if (shownId !== "") setPagerView(INITIAL_PAGER_VIEW);
  }, [shownId]);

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

  const isWritable = (path: VfsPathDto) =>
    path.mount === undefined &&
    roots.some((root) => root.path.rootId === path.rootId && root.capabilities.writable);
  // A share is handled as soon as the shell mounts, maybe before the roots have loaded: the picker
  // asks the latest roots whether a folder is writable.
  const isWritableRef = useRef(isWritable);
  isWritableRef.current = isWritable;
  // Files shared by another app (PWA share target, brief 11.9) go to a folder chosen in the picker;
  // cancelling the picker discards them.
  useShareTarget({
    source: platform.sharedFiles,
    upload: files.upload,
    askFolder: (shared) =>
      picker.pick({
        title: t("share.pickerTitle", { count: shared.length }),
        canChoose: (path) => isWritableRef.current(path),
      }),
  });

  const saveSettingsPatch = (patch: Parameters<typeof save.mutate>[0], done: string) =>
    save.mutate(patch, {
      onSuccess: () => setNotice(done),
      onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) })),
    });

  const reportUserData = (promise: Promise<CoreClientError | null>, done: string) =>
    void promise.then((error) =>
      setNotice(error === null ? done : t("bookmarks.failed", { message: errorText(t, error) })),
    );

  const context = (): AppContext => ({
    layout,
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
    isWritable,
    requestAction: files.request,
    askTarget: ({ mode, items }) =>
      void picker
        .pick({ title: t(mode === "copy" ? "picker.copyTitle" : "picker.moveTitle"), canChoose: isWritable })
        .then((targetDir) => {
          if (targetDir !== null) files.request({ kind: "transfer", mode, items, targetDir });
        }),
    uploading: files.uploading !== null || files.uploadAsked,
    jobs,
    clipboard: clipboard.actions,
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
    bookmarks,
    tabSets,
    setHome: (path) => saveSettingsPatch({ homeFolder: path }, t("tabMenu.homeSet")),
    saveTabSet: () => setSavingTabSet({ busy: false, error: null }),
    addBookmark: (path) => reportUserData(userData.addBookmark(path), t("bookmarks.added")),
    removeBookmark: (path) => reportUserData(userData.removeBookmark(path), t("bookmarks.removed")),
    copyPath: (path) =>
      void platform
        .copyText(formatPathText(path))
        .then((copied) => setNotice(copied ? t("pathMenu.copied") : t("pathMenu.copyFailed"))),
  });
  const navigation = () => ({
    workspace: store.getState(),
    dispatch: store.dispatch,
    newTabId: store.newTabId,
  });
  const contextRef = useRef(context);
  contextRef.current = context;

  const run = useCallback(
    (commandId: string, extra: Partial<Pick<AppContext, "targetDraftId" | "targetTabSetId">> = {}) => {
      setQuick(null);
      setMessages([null, null]);
      void registry.execute(commandId, { ...contextRef.current(), ...extra });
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
  const rowsRef = useRef<readonly [readonly Row[], readonly Row[]]>([views[0].rows, views[1].rows]);
  rowsRef.current = [views[0].rows, views[1].rows];
  const { pressed, longPress, listEvents } = useListEvents({
    store,
    platform,
    rowsRef,
    pageSizes,
    run,
    openFile,
  });

  const setMessage = (panel: PanelIndex, message: string | null) =>
    setMessages((current) => (panel === 0 ? [message, current[1]] : [current[0], message]));

  const panelHandlers = (panel: PanelIndex) => ({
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
    onTabMenu: (tabId: string) => {
      store.dispatch({ type: "activateTab", tabId });
      setMenu({ kind: "tab" });
    },
  });

  const viewportWidth = () => shape.width;
  const commandContext = context();
  const choiceTitle = (request: DraftChoiceRequest) => draftTitle(t, request.existing);
  const active = workspace.activePanel;
  const singleHandlers = panelHandlers(active);

  return (
    <div className="fd-shell" ref={shape.measure} data-layout={shape.layout} data-input={shape.input}>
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
        onBookmarks={() => setMenu({ kind: "bookmarks" })}
        settingsDisabled={settingsQuery.isError}
        onSettings={() => setSettingsOpen(true)}
      />
      {reloadSuggested ? (
        <Banner message={t("app.reloadMessage")} actionLabel={t("app.reload")} onAction={onReload} />
      ) : null}
      <ClipboardBar
        label={t("clipboard.label")}
        drafts={drafts.map((draft) => ({
          id: draft.jobId,
          title: draftTitle(t, draft),
          canPaste: registry.isEnabled("clipboard.paste", { ...commandContext, targetDraftId: draft.jobId }),
        }))}
        pasteLabel={t("clipboard.paste")}
        clearLabel={t("clipboard.clear")}
        onPaste={(draftId) => run("clipboard.paste", { targetDraftId: draftId })}
        onClear={(draftId) => run("clipboard.clear", { targetDraftId: draftId })}
      />
      <DragLayer
        pressed={pressed}
        workspace={workspace}
        views={views}
        isWritable={isWritable}
        onDragging={setDragging}
        onDrop={(action) => {
          platform.vibrate(HAPTIC_MS);
          files.request(action);
        }}
        onDragFrom={({ panel, name }) => {
          store.dispatch({ type: "focusPanel", panel });
          store.dispatch({ type: "setCursor", name });
        }}
      >
        {shape.layout === undefined ? null : layout === "dual" ? (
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
                onLongPress={longPress}
                dropTabId={null}
                viewportWidth={viewportWidth}
                {...listEvents(panel)}
                {...panelHandlers(panel)}
              />
            ))}
          </main>
        ) : (
          <main className="fd-panels fd-panels-single">
            <SingleLayout
              workspace={workspace}
              pagerView={pagerView}
              view={views[active]}
              roots={roots}
              bookmarks={bookmarks}
              tabSets={tabSets}
              formats={settings}
              collator={collator}
              quickSearch={quick?.panel === active ? quick.query : null}
              message={messages[active]}
              focusToken={focusTokens[active]}
              editToken={editTokens[active]}
              list={listEvents(active)}
              onActivateTab={(tabId) => {
                setPagerView(INITIAL_PAGER_VIEW);
                singleHandlers.onActivateTab(tabId);
              }}
              onNewTab={singleHandlers.onNewTab}
              onNavigate={singleHandlers.onNavigate}
              onSubmitPath={singleHandlers.onSubmitPath}
              onPathDone={singleHandlers.onPathDone}
              onSnap={(index) => {
                const outcome = snapToPage(store.getState(), index, {
                  newTabId: store.newTabId,
                  tabDefaults,
                  newTabStart: shape.deviceSettings.newTabStart,
                  home: settings.homeFolder ?? null,
                });
                for (const action of outcome.actions) store.dispatch(action);
                setPagerView(outcome.view);
              }}
              onTabMenu={singleHandlers.onTabMenu}
              onPathMenu={() => setMenu({ kind: "path" })}
              onLongPress={longPress}
              onRefresh={() => run("view.refresh")}
              canSwipe={() =>
                canSwipeTabs({
                  selectionMode: inSelectionMode(activeTab(store.getState())),
                  selectionDrag: dragging,
                })
              }
              onOpenFolder={(path) => {
                setPagerView(INITIAL_PAGER_VIEW);
                navigateIn(navigation(), store.getState().activePanel, path);
              }}
              onOpenTabSet={(tabSetId) => {
                setPagerView(INITIAL_PAGER_VIEW);
                run("tabSet.open", { targetTabSetId: tabSetId });
              }}
              dragging={dragging}
              viewportWidth={viewportWidth}
            />
          </main>
        )}
      </DragLayer>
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
      {layout === "dual" ? (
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
      ) : (
        <ActionBar
          label={t("actionBar.label")}
          buttons={actionBarButtons(t, registry, commandContext, drafts.length > 0)}
          onSelect={(key) => {
            if (key === "menu:more") setMenu({ kind: "more" });
            else if (key === "menu:sortAndView") setMenu({ kind: "sortAndView" });
            else run(key);
          }}
        />
      )}
      <ShellDialogs
        t={t}
        registry={registry}
        commandContext={commandContext}
        run={run}
        menu={menu}
        onMenuClose={() => setMenu(null)}
        files={files}
        defaultPolicy={settings.defaultConflictPolicy}
        picker={picker}
        roots={roots}
        bookmarks={bookmarks}
        tabSets={tabSets}
        onOpenFolder={(path) => navigateIn(navigation(), store.getState().activePanel, path)}
        clipboardChoice={clipboard.choice}
        choiceTitle={choiceTitle}
        onChoice={clipboard.answer}
        savingTabSet={savingTabSet}
        onSaveTabSet={(name) => {
          setSavingTabSet({ busy: true, error: null });
          void userData.saveTabSet(name, tabSetOf(store.getState()).panels).then((error) => {
            if (error === null) {
              setSavingTabSet(null);
              setNotice(t("tabSets.saved", { name }));
            } else setSavingTabSet({ busy: false, error: errorText(t, error) });
          });
        }}
        onTabSetClose={() => setSavingTabSet(null)}
        settingsOpen={settingsOpen}
        settings={settings}
        deviceSettings={shape.deviceSettings}
        saving={save.isPending}
        onSettingsClose={() => setSettingsOpen(false)}
        onSettingsSave={(patch, device) => {
          shape.saveDeviceSettings(device);
          if (Object.keys(patch).length === 0) {
            setSettingsOpen(false);
            setNotice(t("settings.saved"));
            return;
          }
          save.mutate(patch, {
            onSuccess: ({ outcome }) => {
              setSettingsOpen(false);
              setNotice(outcome === "saved" ? t("settings.saved") : t("settings.conflictRetried"));
            },
            onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) })),
          });
        }}
      />
    </div>
  );
}
