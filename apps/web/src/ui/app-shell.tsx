import type { UserSettingsDto } from "@fdash/contracts";
import { Banner, UiRoot } from "@fdash/ui-kit";
import {
  activeTab,
  buildKeymap,
  clipboardDrafts,
  DEFAULT_DESKTOP_KEYMAP,
  type DeviceSettingsStore,
  INITIAL_QUESTION_STATE,
  isActiveJob,
  nameCollator,
  type Platform,
  type QuestionState,
  questionToAsk,
  type Row,
  type SelectionInfo,
  selectionInfo,
  selectionSummary,
} from "@fdash/web-core";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useClipboard } from "../features/clipboard/use-clipboard.ts";
import { DragLayer } from "../features/drag/drag-layer.tsx";
import { useFileActions } from "../features/files/use-file-actions.ts";
import { useFolderPicker } from "../features/folder-picker/use-folder-picker.ts";
import { useCoreEvents, useJobActions, useJobs } from "../features/jobs/use-jobs.ts";
import { useKeyboard } from "../features/keyboard/use-keyboard.ts";
import { useLayout } from "../features/layout/use-layout.ts";
import { createFormatters } from "../features/panel/format.ts";
import { usePanelView, useRoots } from "../features/panel/use-panel-view.ts";
import { DEFAULT_SETTINGS, useSaveSettings, useSettings } from "../features/settings/use-settings.ts";
import { useTabDefaultsSync } from "../features/settings/use-tab-defaults-sync.ts";
import { useSharedFilesPicker } from "../features/share/use-share-target.ts";
import { usePanelHandlers } from "../features/shell/use-panel-handlers.ts";
import { usePanelSignals } from "../features/shell/use-panel-signals.ts";
import { useQuickSearch } from "../features/shell/use-quick-search.ts";
import { useSelectionBack } from "../features/shell/use-selection-back.ts";
import { useShellContext } from "../features/shell/use-shell-context.ts";
import { useShellDialogActions } from "../features/shell/use-shell-dialog-actions.ts";
import { useShellNotices } from "../features/shell/use-shell-notices.ts";
import { useBookmarks, useTabSets, useUserDataActions } from "../features/user-data/use-user-data.ts";
import { useWorkspace, type WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { AppHeader } from "./app-header.tsx";
import { draftTitle, headerNotice, type ShellMenu } from "./app-shell-parts.ts";
import { BottomBar } from "./bottom-bar.tsx";
import { DraftsBar } from "./drafts-bar.tsx";
import { JobsPanel } from "./jobs-panel.tsx";
import { ShellDialogs } from "./shell-dialogs.tsx";
import { HAPTIC_MS, useListEvents } from "./use-list-events.ts";
import { WorkspaceView } from "./workspace-view.tsx";

export interface AppShellProps {
  readonly store: WorkspaceStore;
  readonly platform: Platform;
  readonly deviceSettings: DeviceSettingsStore;
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

/**
 * The app shell: header, clipboard bar, the dual layout (two panels and the function-key bar,
 * brief 11.6) or the single layout (paged tabs and the action bar, brief 11.7) as the layout
 * policy decides, the jobs drawer and the dialogs. It composes features (hooks under
 * `features/shell`) and ui-kit components; behaviour lives in web-core commands, and switching
 * layouts keeps the workspace model as it is.
 */
export function AppShell({ store, platform, deviceSettings, reloadSuggested, onReload }: AppShellProps) {
  const { t, i18n } = useTranslation();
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
  const rowsRef = useRef<readonly [readonly Row[], readonly Row[]]>([views[0].rows, views[1].rows]);
  rowsRef.current = [views[0].rows, views[1].rows];
  const pageSizes = useRef<[number, number]>([20, 20]);
  const keymap = useMemo(() => buildKeymap(DEFAULT_DESKTOP_KEYMAP, settings.keymap), [settings.keymap]);
  const tabDefaults = useTabDefaultsSync(store, settings, settingsQuery.data !== undefined);
  const signals = usePanelSignals(workspace.activePanel);
  const quickSearch = useQuickSearch(store, rowsRef, collator);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [menu, setMenu] = useState<ShellMenu | null>(null);
  const [dragging, setDragging] = useState(false);
  const [questions, setQuestions] = useState<QuestionState>(INITIAL_QUESTION_STATE);
  const [info, setInfo] = useState<SelectionInfo | null>(null);
  const jobsDrawerId = useId();
  const connected = useCoreEvents();
  const { jobs, loaded: jobsLoaded } = useJobs();
  const jobActions = useJobActions();
  const drafts = clipboardDrafts(jobs);
  const formatters = useMemo(() => createFormatters(settings), [settings]);
  const picker = useFolderPicker();
  const clearSelection = useCallback(
    () => store.dispatch({ type: "select", names: [], mode: "replace" }),
    [store],
  );
  const notices = useShellNotices({ t, clearSelection, save });
  const clipboard = useClipboard(notices.clipboardEvents);
  const dialogs = useShellDialogActions({
    t,
    store,
    save,
    userData,
    saveDeviceSettings: shape.saveDeviceSettings,
    setNotice: notices.setNotice,
  });
  // An upload's question about existing names waits while another dialog is open (R-W2).
  const otherDialogOpen =
    dialogs.settingsOpen ||
    questionToAsk(jobs, questions) !== undefined ||
    menu !== null ||
    info !== null ||
    picker.request !== null ||
    clipboard.choice !== null ||
    dialogs.savingTabSet !== null;
  const files = useFileActions(platform, notices.fileEvents, otherDialogOpen);
  const shell = useShellContext({
    t,
    store,
    platform,
    layout,
    tabDefaults,
    rowsRef,
    pageSizes,
    roots,
    files,
    picker,
    clipboard: clipboard.actions,
    jobs,
    runJobAction: jobActions.run,
    toggleJobs: () => setJobsOpen((open) => !open),
    setQuestions,
    setNotice: notices.setNotice,
    bookmarks,
    tabSets,
    userData,
    reportUserData: notices.reportUserData,
    saveSettingsPatch: notices.saveSettingsPatch,
    saveTabSet: dialogs.askTabSetName,
    editPath: signals.editPath,
    showInfo: () => {
      const state = store.getState();
      setInfo(selectionInfo(activeTab(state), rowsRef.current[state.activePanel]));
    },
    beforeRun: () => {
      quickSearch.end();
      signals.clearMessages();
    },
  });
  const { registry, run } = shell;

  useSharedFilesPicker({ platform, upload: files.upload, picker, isWritable: shell.isWritable });
  useKeyboard({ platform, keymap, run, onType: quickSearch.type });
  useSelectionBack(platform, shape.layout, workspace, run);
  const { pressed, longPress, listEvents } = useListEvents({
    store,
    platform,
    rowsRef,
    pageSizes,
    run,
    openFile: shell.openFile,
  });
  const panels = usePanelHandlers({
    t,
    store,
    run,
    focusList: signals.focusList,
    setMessage: signals.setMessage,
    openTabMenu: () => setMenu({ kind: "tab" }),
  });
  const commandContext = shell.context();
  const shownTab = activeTab(workspace);
  const shownSelection =
    shownTab.selection.length === 0
      ? null
      : selectionSummary(views[workspace.activePanel].rows, shownTab.selection);

  return (
    <UiRoot
      ref={shape.measure}
      input={shape.input}
      theme={settings.theme}
      density={shape.deviceSettings.density}
      className="flex flex-col overscroll-none *:shrink-0"
    >
      <AppHeader
        layout={layout}
        notice={headerNotice(t, notices.notice, settingsQuery.isError ? settingsQuery.error : null, keymap)}
        connected={connected}
        canUpload={registry.isEnabled("file.upload", commandContext)}
        onUpload={() => run("file.upload")}
        activeJobs={jobs.filter(isActiveJob).length}
        jobsOpen={jobsOpen}
        jobsDrawerId={jobsDrawerId}
        onToggleJobs={() => run("jobs.toggle")}
        onBookmarks={() => setMenu({ kind: "bookmarks" })}
        settingsDisabled={settingsQuery.isError}
        onSettings={dialogs.openSettings}
      />
      {reloadSuggested ? (
        <Banner message={t("app.reloadMessage")} actionLabel={t("app.reload")} onAction={onReload} />
      ) : null}
      <DraftsBar drafts={drafts} registry={registry} context={commandContext} run={run} />
      <DragLayer
        pressed={pressed}
        workspace={workspace}
        views={views}
        isWritable={shell.isWritable}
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
        <WorkspaceView
          shape={shape}
          store={store}
          workspace={workspace}
          views={views}
          roots={roots}
          bookmarks={bookmarks}
          tabSets={tabSets}
          settings={settings}
          tabDefaults={tabDefaults}
          collator={collator}
          quick={quickSearch.quick}
          signals={signals}
          listEvents={listEvents}
          onLongPress={longPress}
          handlers={panels.handlers}
          dragging={dragging}
          run={run}
          openFolder={panels.openFolder}
          onMenu={setMenu}
        />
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
          void registry.execute(commandId, { ...shell.contextRef.current(), targetJobId: jobId })
        }
        onNotice={notices.setNotice}
      />
      <BottomBar
        layout={layout}
        keymap={keymap}
        registry={registry}
        context={commandContext}
        hasDraft={drafts.length > 0}
        selection={shownSelection}
        formats={formatters}
        run={run}
        onMenu={setMenu}
      />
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
        onOpenFolder={panels.openFolder}
        clipboardChoice={clipboard.choice}
        choiceTitle={(request) => draftTitle(t, request.existing)}
        onChoice={clipboard.answer}
        savingTabSet={dialogs.savingTabSet}
        onSaveTabSet={dialogs.saveTabSet}
        onTabSetClose={dialogs.closeTabSet}
        settingsOpen={dialogs.settingsOpen}
        settings={settings}
        deviceSettings={shape.deviceSettings}
        saving={save.isPending}
        onSettingsClose={dialogs.closeSettings}
        onSettingsSave={dialogs.saveSettings}
        info={info}
        formats={formatters}
        onInfoClose={() => setInfo(null)}
      />
    </UiRoot>
  );
}
