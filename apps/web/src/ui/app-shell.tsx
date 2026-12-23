import { Banner, UiRoot } from "@fdash-app/ui-kit";
import {
  activeTab,
  backEndsSelection,
  clipboardDrafts,
  type DeviceSettingsStore,
  INITIAL_QUESTION_STATE,
  mouseSettings,
  type NavigationController,
  nameCollator,
  type Platform,
  type QuestionState,
  questionToAsk,
  shownTabId,
} from "@fdash-app/web-core";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useClipboard } from "../features/clipboard/use-clipboard.ts";
import type { DragEnvironment } from "../features/drag/drag-environment.ts";
import { useFiles } from "../features/files/use-files.ts";
import { useFolderPicker } from "../features/folder-picker/use-folder-picker.ts";
import { useJobCorner } from "../features/jobs/use-job-corner.ts";
import { useKeyboard } from "../features/keyboard/use-keyboard.ts";
import { useKeymap } from "../features/keyboard/use-keymap.ts";
import { useLayout } from "../features/layout/use-layout.ts";
import { createFormatters } from "../features/panel/format.ts";
import { usePanelViews } from "../features/panel/use-panel-view.ts";
import { useTabsFollowRows } from "../features/panel/use-tabs-follow-rows.ts";
import { useTabDefaultsSync } from "../features/settings/use-tab-defaults-sync.ts";
import { useActionBar } from "../features/shell/use-action-bar.ts";
import { useNavigation } from "../features/shell/use-navigation.ts";
import { usePanelHandlers } from "../features/shell/use-panel-handlers.ts";
import { usePanelSignals } from "../features/shell/use-panel-signals.ts";
import { usePlacesDrawer } from "../features/shell/use-places-drawer.ts";
import { useShellContext } from "../features/shell/use-shell-context.ts";
import { useShellData } from "../features/shell/use-shell-data.ts";
import { useShellDialogActions } from "../features/shell/use-shell-dialog-actions.ts";
import { useShellMenus } from "../features/shell/use-shell-menus.ts";
import { useShellNotices } from "../features/shell/use-shell-notices.ts";
import { useWorkspace, type WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { useModuleShell, useModules } from "../modules/index.ts";
import { appMenuAttention, shownSelectionSummary, standingMessages } from "./app-shell-parts.ts";
import { pathRowEndWithHome } from "./go-home-button.tsx";
import { jobsModel } from "./job-items.ts";
import { JobQuestions } from "./job-questions.tsx";
import { LAYOUTS } from "./layouts/layouts.ts";
import { PluginDialogs } from "./plugin-dialogs.tsx";
import { RestartOverlay } from "./restart-overlay.tsx";
import { ShellDialogs, shellDialogOpen } from "./shell-dialogs.tsx";
import { useDocumentTitle } from "./use-document-title.ts";
import { useListEvents } from "./use-list-events.ts";
import { useShellDrag } from "./use-shell-drag.ts";

export interface AppShellProps {
  readonly store: WorkspaceStore;
  /** The address and Back and Forward (brief 11.12). */
  readonly navigation: NavigationController;
  readonly platform: Platform;
  readonly deviceSettings: DeviceSettingsStore;
  /** Hit tests, keys and files from the computer while dragging; absent in component tests. */
  readonly dragEnvironment?: DragEnvironment;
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
  dragEnvironment,
  reloadSuggested,
  onReload,
}: AppShellProps) {
  const { t, i18n } = useTranslation();
  const workspace = useWorkspace(store);
  const shape = useLayout(deviceSettings, platform);
  // `undefined` until the shell was measured (before the first paint): no composition is shown.
  const { layout } = shape;
  const data = useShellData();
  const { settingsQuery, settings, save, roots, jobs, jobActions } = data;
  useDocumentTitle(platform, workspace, roots);
  const collator = useMemo(() => nameCollator(i18n.language), [i18n.language]);
  const signals = usePanelSignals(workspace.activePanel);
  // Feature modules (type to filter) reach the shell only through `useModules` and `useModuleShell`.
  const modules = useModules(store, platform);
  const { views, rowsRef } = usePanelViews(workspace, collator, modules.narrowing);
  useTabsFollowRows(store, views, modules.narrowing);
  const pageSizes = useRef<[number, number]>([20, 20]);
  const tabDefaults = useTabDefaultsSync(store, settings, settingsQuery.data !== undefined);
  const places = usePlacesDrawer(shownTabId(workspace));
  const corner = useJobCorner(jobs, data.jobsLoaded, platform.now);
  const menus = useShellMenus(store, rowsRef);
  const [questions, setQuestions] = useState<QuestionState>(INITIAL_QUESTION_STATE);
  const hasDraft = clipboardDrafts(jobs).length > 0;
  const formatters = useMemo(() => createFormatters(settings), [settings]);
  const actionBar = useActionBar(settings.actionBar, shape.width);
  const picker = useFolderPicker();
  const notices = useShellNotices({ t, store, save, now: platform.now, size: formatters.size });
  const clipboard = useClipboard(notices.clipboardEvents);
  const dialogs = useShellDialogActions({
    t,
    save,
    saveDeviceSettings: shape.saveDeviceSettings,
    setNotice: notices.setNotice,
    pickFiles: () => platform.pickFiles(),
  });
  // An upload's question about existing names waits while another dialog is open (R-W2).
  const otherDialogOpen =
    shellDialogOpen({ menu: menus.menu, picker, clipboard, dialogs, info: menus.info, modules }) ||
    questionToAsk(jobs, questions) !== undefined;
  const { files, inlineEditor } = useFiles(platform, notices.fileEvents, otherDialogOpen, store, views);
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
    toggleJobs: corner.toggle,
    showJob: corner.show,
    toggleJobsPin: corner.togglePin,
    dismissJobCard: corner.dismiss,
    focusedJobId: corner.focusedRow,
    openJobs: corner.openList,
    status: notices.status,
    setQuestions,
    saveSettingsPatch: notices.saveSettingsPatch,
    homeFolder: settings.homeFolder ?? null,
    showPlaces: () => menus.setMenu({ kind: "places" }),
    showPlacesDrawer: places.showPlaces,
    settingsAvailable: !settingsQuery.isError,
    openSettings: dialogs.openSettings,
    openAbout: dialogs.openAbout,
    editPath: signals.editPath,
    showInfo: menus.showInfo,
    openContextMenu: menus.openContextMenu,
    openSortMenu: () => menus.setMenu({ kind: "sort" }),
    beforeRun: signals.clearMessages,
    pointer: shape.input,
  });
  const { registry, run } = shell;
  const keymap = useKeymap(settings.keymap, registry);
  useModuleShell(modules, { ...shell, ...signals, store, rowsRef, notify: notices.setNotice, picker, files });
  useKeyboard({ platform, keymap, run, isEnabled: shell.isEnabled, onType: modules.type });
  const backEnds = layout !== undefined && backEndsSelection(layout, activeTab(workspace));
  useNavigation(navigation, { t, run, store, setMessage: signals.setMessage, backEndsSelection: backEnds });
  const { pressed, longPress, listEvents, hold } = useListEvents({
    store,
    platform,
    rowsRef,
    pageSizes,
    run,
    downloadFile: shell.downloadFile,
    mouse: mouseSettings(shape.deviceSettings),
    menus,
  });
  const drag = useShellDrag({
    store,
    workspace,
    views,
    pressed,
    isWritable: shell.isWritable,
    platform,
    events: notices.fileEvents,
    files,
    environment: dragEnvironment,
    device: { settings: shape.deviceSettings, save: shape.saveDeviceSettings },
    context: shell.context,
    menus,
  });
  const panels = usePanelHandlers({
    t,
    store,
    run,
    focusList: signals.focusList,
    setMessage: signals.setMessage,
    menus,
  });
  const commandContext = shell.context();
  const shownSelection = shownSelectionSummary(workspace, views);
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
            menuOpen: menus.menu?.kind === "app",
            openMenu: (anchor) => menus.setMenu({ kind: "app", anchor }),
            attention: appMenuAttention(t, registry, commandContext, hasDraft, actionBar),
          }}
          frame={{
            top: reloadSuggested ? (
              <Banner message={t("app.reloadMessage")} actionLabel={t("app.reload")} onAction={onReload} />
            ) : null,
            drag,
            hold,
            rowDecorations: (props) => modules.rowDecorators({ ...props, device: shape.deviceSettings }),
            inlineEditor,
          }}
          status={{
            message: notices.status.message(standingMessages(t, data.connected, settingsQuery, keymap)),
            run,
          }}
          jobs={{
            ...jobsModel(
              t,
              corner,
              jobs,
              run,
              (commandId, jobId) => registry.isEnabled(commandId, { ...commandContext, targetJobId: jobId }),
              (job) => modules.jobDetails({ job, formats: formatters, now: platform.now() }),
            ),
            headingEnd: modules.jobsHeading(),
            restartScheduled: commandContext.restartScheduled === true,
          }}
          workspace={{
            store,
            workspace,
            views,
            roots,
            settings,
            deviceSettings: shape.deviceSettings,
            saveDeviceSettings: shape.saveDeviceSettings,
            tabDefaults,
            collator,
            narrowing: modules.narrowing,
            panelFooter: modules.panelFooter,
            pathRowEnd: pathRowEndWithHome({ t, registry, store, run }, modules.pathRowEnd),
            placesSections: modules.placesSections,
            listGesture: modules.listGesture,
            listOverlay: modules.listOverlay,
            signals,
            places,
            listEvents,
            onLongPress: longPress,
            handlers: panels.handlers,
            viewportWidth: () => shape.width,
            run,
            openFolder: panels.openFolder,
            onMenu: menus.setMenu,
          }}
          bar={{
            keymap,
            registry,
            context: commandContext,
            hasDraft,
            actionBar,
            selection: shownSelection,
            formats: formatters,
            run,
            onMenu: menus.setMenu,
          }}
        />
      )}
      <JobQuestions
        jobs={jobs}
        loaded={data.jobsLoaded}
        roots={roots}
        formats={formatters}
        questions={questions}
        onQuestions={setQuestions}
        onNotice={notices.setNotice}
      />
      <PluginDialogs shell={shell} platform={platform} onNotice={notices.setNotice} />
      <RestartOverlay onReload={onReload} />
      <ShellDialogs
        t={t}
        registry={registry}
        keymap={keymap}
        actionBar={actionBar}
        commandContext={commandContext}
        hasDraft={hasDraft}
        run={run}
        menu={menus.menu}
        onMenuClose={() => menus.setMenu(null)}
        files={files}
        defaultPolicy={settings.defaultConflictPolicy}
        picker={picker}
        roots={roots}
        modules={modules}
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
