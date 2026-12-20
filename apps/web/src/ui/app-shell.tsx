import { Banner, UiRoot } from "@fdash/ui-kit";
import {
  activeTab,
  backEndsSelection,
  buildKeymap,
  clipboardDrafts,
  DEFAULT_DESKTOP_KEYMAP,
  type DeviceSettingsStore,
  headerItems,
  INITIAL_QUESTION_STATE,
  isActiveJob,
  type NavigationController,
  nameCollator,
  type Platform,
  type QuestionState,
  questionToAsk,
  selectionSummary,
} from "@fdash/web-core";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useClipboard } from "../features/clipboard/use-clipboard.ts";
import { useFileActions } from "../features/files/use-file-actions.ts";
import { useFolderPicker } from "../features/folder-picker/use-folder-picker.ts";
import { useKeyboard } from "../features/keyboard/use-keyboard.ts";
import { useLayout } from "../features/layout/use-layout.ts";
import { createFormatters } from "../features/panel/format.ts";
import { usePanelViews } from "../features/panel/use-panel-view.ts";
import { useTabDefaultsSync } from "../features/settings/use-tab-defaults-sync.ts";
import { useSharedFilesPicker } from "../features/share/use-share-target.ts";
import { useNavigation } from "../features/shell/use-navigation.ts";
import { usePanelHandlers } from "../features/shell/use-panel-handlers.ts";
import { usePanelSignals } from "../features/shell/use-panel-signals.ts";
import { useQuickSearch } from "../features/shell/use-quick-search.ts";
import { useShellContext } from "../features/shell/use-shell-context.ts";
import { useShellData } from "../features/shell/use-shell-data.ts";
import { useShellDialogActions } from "../features/shell/use-shell-dialog-actions.ts";
import { useShellMenus } from "../features/shell/use-shell-menus.ts";
import { useShellNotices } from "../features/shell/use-shell-notices.ts";
import { useWorkspace, type WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { headerNotice } from "./app-shell-parts.ts";
import { DraftsBar } from "./drafts-bar.tsx";
import { JobsPanel } from "./jobs-panel.tsx";
import { headerActions } from "./layouts/header-actions.ts";
import { LAYOUTS } from "./layouts/layouts.ts";
import { ShellDialogs, shellDialogOpen } from "./shell-dialogs.tsx";
import { HAPTIC_MS, useListEvents } from "./use-list-events.ts";

export interface AppShellProps {
  readonly store: WorkspaceStore;
  /** The address and Back and Forward (brief 11.12). */
  readonly navigation: NavigationController;
  readonly platform: Platform;
  readonly deviceSettings: DeviceSettingsStore;
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

/**
 * The app shell: the state and services every layout shares (hooks under `features/shell`), the
 * layout composition the layout policy decides (`LAYOUTS`: the dual layout of brief 11.6 or the
 * single layout of brief 11.7, each with its own header and bottom bar) and the dialogs. This is
 * the only component that knows which layout is shown; behaviour lives in web-core commands, and
 * switching layouts keeps the workspace model as it is.
 */
export function AppShell({
  store,
  navigation,
  platform,
  deviceSettings,
  reloadSuggested,
  onReload,
}: AppShellProps) {
  const { t, i18n } = useTranslation();
  const workspace = useWorkspace(store);
  const shape = useLayout(deviceSettings, platform);
  // `undefined` until the shell was measured (before the first paint): no composition is shown.
  const { layout } = shape;
  const data = useShellData();
  const { settingsQuery, settings, save, roots, tabSets, bookmarks, userData, jobs, jobActions } = data;
  const collator = useMemo(() => nameCollator(i18n.language), [i18n.language]);
  const { views, rowsRef } = usePanelViews(workspace, collator);
  const pageSizes = useRef<[number, number]>([20, 20]);
  const keymap = useMemo(() => buildKeymap(DEFAULT_DESKTOP_KEYMAP, settings.keymap), [settings.keymap]);
  const tabDefaults = useTabDefaultsSync(store, settings, settingsQuery.data !== undefined);
  const signals = usePanelSignals(workspace.activePanel);
  const quickSearch = useQuickSearch(store, rowsRef, collator);
  const [jobsOpen, setJobsOpen] = useState(false);
  const menus = useShellMenus(store, rowsRef);
  const [dragging, setDragging] = useState(false);
  const [questions, setQuestions] = useState<QuestionState>(INITIAL_QUESTION_STATE);
  const jobsDrawerId = useId();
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
    shellDialogOpen({ menu: menus.menu, picker, clipboard, dialogs, info: menus.info }) ||
    questionToAsk(jobs, questions) !== undefined;
  const files = useFileActions(platform, notices.fileEvents, otherDialogOpen);
  const shell = useShellContext({
    t,
    store,
    platform,
    layout: layout ?? "dual",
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
    showBookmarks: () => menus.setMenu({ kind: "bookmarks" }),
    settingsAvailable: !settingsQuery.isError,
    openSettings: dialogs.openSettings,
    editPath: signals.editPath,
    showInfo: menus.showInfo,
    openContextMenu: menus.openContextMenu,
    beforeRun: () => {
      quickSearch.end();
      signals.clearMessages();
    },
  });
  const { registry, run } = shell;

  useSharedFilesPicker({ platform, upload: files.upload, picker, isWritable: shell.isWritable });
  useKeyboard({ platform, keymap, run, onType: quickSearch.type });
  const backEnds = layout !== undefined && backEndsSelection(layout, activeTab(workspace));
  useNavigation(navigation, { t, run, store, setMessage: signals.setMessage, backEndsSelection: backEnds });
  const { pressed, longPress, listEvents } = useListEvents({
    store,
    platform,
    rowsRef,
    pageSizes,
    run,
    openFile: shell.openFile,
    mouseSelection: shape.deviceSettings.mouseSelection,
    menus,
  });
  const panels = usePanelHandlers({
    t,
    store,
    run,
    focusList: signals.focusList,
    setMessage: signals.setMessage,
    openTabMenu: menus.openTabMenu,
  });
  const commandContext = shell.context();
  const shownTab = activeTab(workspace);
  const shownSelection =
    shownTab.selection.length === 0
      ? null
      : selectionSummary(views[workspace.activePanel].rows, shownTab.selection);
  const Composition = layout === undefined ? null : LAYOUTS[layout];

  return (
    <UiRoot
      ref={shape.measure}
      input={shape.input}
      theme={settings.theme}
      density={shape.deviceSettings.density}
      className="flex flex-col overscroll-none *:shrink-0"
    >
      {Composition === null ? null : (
        <Composition
          header={{
            notice: headerNotice(
              t,
              notices.notice,
              settingsQuery.isError ? settingsQuery.error : null,
              keymap,
            ),
            connected: data.connected,
            actions: headerActions(
              t,
              headerItems((commandId) => registry.isEnabled(commandId, commandContext)),
              { activeJobs: jobs.filter(isActiveJob).length, jobsOpen, jobsDrawerId },
            ),
            run,
          }}
          frame={{
            top: (
              <>
                {reloadSuggested ? (
                  <Banner
                    message={t("app.reloadMessage")}
                    actionLabel={t("app.reload")}
                    onAction={onReload}
                  />
                ) : null}
                <DraftsBar drafts={drafts} registry={registry} context={commandContext} run={run} />
              </>
            ),
            drag: {
              pressed,
              workspace,
              views,
              isWritable: shell.isWritable,
              onDragging: setDragging,
              onDrop: (action) => {
                platform.vibrate(HAPTIC_MS);
                files.request(action);
              },
              onDragFrom: ({ panel, name }) => {
                store.dispatch({ type: "focusPanel", panel });
                store.dispatch({ type: "setCursor", name });
              },
            },
            bottom: (
              <JobsPanel
                jobs={jobs}
                loaded={data.jobsLoaded}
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
            ),
          }}
          workspace={{
            store,
            workspace,
            views,
            roots,
            bookmarks,
            tabSets,
            settings,
            deviceSettings: shape.deviceSettings,
            saveDeviceSettings: shape.saveDeviceSettings,
            tabDefaults,
            collator,
            quick: quickSearch.quick,
            signals,
            listEvents,
            onLongPress: longPress,
            handlers: panels.handlers,
            dragging,
            viewportWidth: () => shape.width,
            run,
            openFolder: panels.openFolder,
            onMenu: menus.setMenu,
          }}
          bar={{
            keymap,
            registry,
            context: commandContext,
            hasDraft: drafts.length > 0,
            selection: shownSelection,
            formats: formatters,
            run,
            onMenu: menus.setMenu,
          }}
        />
      )}
      <ShellDialogs
        t={t}
        registry={registry}
        keymap={keymap}
        commandContext={commandContext}
        run={run}
        menu={menus.menu}
        onMenuClose={() => menus.setMenu(null)}
        files={files}
        defaultPolicy={settings.defaultConflictPolicy}
        picker={picker}
        roots={roots}
        bookmarks={bookmarks}
        tabSets={tabSets}
        onOpenFolder={panels.openFolder}
        clipboard={clipboard}
        dialogs={dialogs}
        settings={settings}
        deviceSettings={shape.deviceSettings}
        saving={save.isPending}
        info={menus.info}
        formats={formatters}
        onInfoClose={() => menus.setInfo(null)}
      />
    </UiRoot>
  );
}
