import type { DeviceSettingsStore, NavigationController, Platform } from "@fdash-app/web-core";
import {
  activeFolder,
  backEndsSelection,
  clipboardDrafts,
  INITIAL_QUESTION_STATE,
  mouseSettings,
  nameCollator,
  type QuestionState,
  questionToAsk,
  shownTabId,
} from "@fdash-app/web-core";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useModuleShell, useModules } from "../../modules/index.ts";
import { shownSelectionSummary } from "../../ui/app-shell-parts.ts";
import { shellDialogOpen } from "../../ui/shell-dialogs.tsx";
import { useDocumentTitle } from "../../ui/use-document-title.ts";
import { useListEvents } from "../../ui/use-list-events.ts";
import { useShellDrag } from "../../ui/use-shell-drag.ts";
import { useClipboard } from "../clipboard/use-clipboard.ts";
import type { DragEnvironment } from "../drag/drag-environment.ts";
import { useFiles } from "../files/use-files.ts";
import { useFolderPicker } from "../folder-picker/use-folder-picker.ts";
import { useJobCorner } from "../jobs/use-job-corner.ts";
import { useKeyboard } from "../keyboard/use-keyboard.ts";
import { useKeymap } from "../keyboard/use-keymap.ts";
import { useLayout } from "../layout/use-layout.ts";
import { createFormatters } from "../panel/format.ts";
import { usePanelViews } from "../panel/use-panel-view.ts";
import { useTabsFollowRows } from "../panel/use-tabs-follow-rows.ts";
import { useTabDefaultsSync } from "../settings/use-tab-defaults-sync.ts";
import { useViewerWindow } from "../viewers/use-viewer-window.ts";
import { useWorkspace, type WorkspaceStore } from "../workspace/workspace-store.ts";
import { useActionBar } from "./use-action-bar.ts";
import { useLayoutSurface } from "./use-layout-surface.ts";
import { useNavigation } from "./use-navigation.ts";
import { usePanelHandlers } from "./use-panel-handlers.ts";
import { usePanelSignals } from "./use-panel-signals.ts";
import { useShellContext } from "./use-shell-context.ts";
import { useShellData } from "./use-shell-data.ts";
import { useShellDialogActions } from "./use-shell-dialog-actions.ts";
import { useShellMenus } from "./use-shell-menus.ts";
import { useShellNotices } from "./use-shell-notices.ts";

/** What the shell is started with (the app's environment). */
export interface ShellInputs {
  readonly store: WorkspaceStore;
  /** The address and Back and Forward (brief 11.12). */
  readonly navigation: NavigationController;
  readonly platform: Platform;
  readonly deviceSettings: DeviceSettingsStore;
  /** Hit tests, keys and files from the computer while dragging; absent in component tests. */
  readonly dragEnvironment?: DragEnvironment | undefined;
}

/**
 * The state and services every layout shares, wired together (the hooks under `features/shell`):
 * the workspace, the layout and input policies, data from the core, the command context with its
 * registry and keys, feature modules, menus, dialogs, drags, notices and jobs. `AppShell` draws
 * what this returns; behaviour stays in web-core commands.
 */
export function useShell({ store, navigation, platform, deviceSettings, dragEnvironment }: ShellInputs) {
  const { t, i18n } = useTranslation();
  const workspace = useWorkspace(store);
  const shape = useLayout(deviceSettings, platform);
  // `undefined` until the shell was measured (before the first paint): no composition is shown.
  const { layout } = shape;
  const data = useShellData(platform);
  const { settingsQuery, settings, save, roots, jobs, jobActions } = data;
  useDocumentTitle(platform, workspace, roots);
  const collator = useMemo(() => nameCollator(i18n.language), [i18n.language]);
  const signals = usePanelSignals(workspace.activePanel);
  // Feature modules (type to filter) reach the shell only through `useModules` and `useModuleShell`.
  const modules = useModules(store, platform);
  const { views, rowsRef, rowsOfTab } = usePanelViews(workspace, collator, modules.narrowing);
  useTabsFollowRows(store, views, modules.narrowing);
  const pageSizes = useRef<[number, number]>([20, 20]);
  const tabDefaults = useTabDefaultsSync(store, settings, settingsQuery.data !== undefined);
  const surface = useLayoutSurface(shownTabId(workspace));
  const viewerWindow = useViewerWindow({
    layout: layout ?? "dual",
    workspace,
    shape,
    corner: useJobCorner(jobs, data.jobsLoaded, platform.now),
  });
  const { corner } = viewerWindow;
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
    platform,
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
    corner,
    status: notices.status,
    setQuestions,
    saveSettingsPatch: notices.saveSettingsPatch,
    homeFolder: settings.homeFolder ?? null,
    views: {
      showPlaces: () => menus.setMenu({ kind: "places" }),
      showSurface: surface.show,
      settingsAvailable: !settingsQuery.isError,
      openSettings: dialogs.openSettings,
      openAbout: dialogs.openAbout,
      editPath: signals.editPath,
      showInfo: menus.showInfo,
      openContextMenu: menus.openContextMenu,
      openSortMenu: () => menus.setMenu({ kind: "sort" }),
    },
    beforeRun: signals.clearMessages,
    input: shape.input,
    viewerWindow,
  });
  const { registry, run } = shell;
  const keymap = useKeymap(settings.keymap, registry);
  useModuleShell(modules, { ...shell, ...signals, rowsRef, notify: notices.setNotice, picker, files });
  useKeyboard({
    platform,
    keymap,
    run,
    isEnabled: shell.isEnabled,
    workspace,
    onType: modules.type,
  });
  const backEnds = layout !== undefined && backEndsSelection(layout, activeFolder(workspace));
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

  return {
    t,
    store,
    platform,
    workspace,
    shape,
    layout,
    data,
    settingsQuery,
    settings,
    roots,
    jobs,
    collator,
    signals,
    modules,
    views,
    tabDefaults,
    surface,
    corner,
    menus,
    questions,
    setQuestions,
    hasDraft,
    formatters,
    actionBar,
    picker,
    notices,
    clipboard,
    dialogs,
    files,
    inlineEditor,
    shell,
    registry,
    run,
    keymap,
    longPress,
    listEvents,
    hold,
    drag,
    panels,
    commandContext,
    shownSelection,
    viewerWindow,
    rowsOfTab,
  };
}
