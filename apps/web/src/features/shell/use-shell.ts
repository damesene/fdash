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
import { useFiles } from "../files/use-files.ts";
import { useFolderPicker } from "../folder-picker/use-folder-picker.ts";
import { useJobCorner } from "../jobs/use-job-corner.ts";
import { useKeyboard } from "../keyboard/use-keyboard.ts";
import { useKeymap } from "../keyboard/use-keymap.ts";
import { type LayoutState, useLayout } from "../layout/use-layout.ts";
import { createFormatters } from "../panel/format.ts";
import { usePanelViews } from "../panel/use-panel-view.ts";
import { useTabsFollowRows } from "../panel/use-tabs-follow-rows.ts";
import { useOldDeviceSettings } from "../settings/use-old-device-settings.ts";
import { useTabDefaultsSync } from "../settings/use-tab-defaults-sync.ts";
import { useDetachedWindows } from "../windows/use-detached-windows.ts";
import { useWorkspace } from "../workspace/workspace-store.ts";
import type { ShellInputs } from "./shell-inputs.ts";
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

/**
 * The state and services every layout shares, wired together (the hooks under `features/shell`):
 * the workspace, the layout and input policies, data from the core, the command context with its
 * registry and keys, feature modules, menus, dialogs, drags, notices and jobs. `AppShell` draws
 * what this returns; behaviour stays in web-core commands.
 */
export function useShell(inputs: ShellInputs) {
  const { store, navigation, platform, deviceSettings, dragEnvironment, windows } = inputs;
  const { t, i18n } = useTranslation();
  const workspace = useWorkspace(store);
  const measured = useLayout(deviceSettings, platform);
  // `undefined` until the shell was measured (before the first paint): no composition is shown.
  const { layout } = measured;
  const data = useShellData(platform);
  const { settingsQuery, settings, save, roots, jobs, jobActions } = data;
  useOldDeviceSettings(deviceSettings, save);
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
  const corner = useJobCorner(jobs, data.jobsLoaded, platform.now);
  const menus = useShellMenus(store, rowsRef);
  const [questions, setQuestions] = useState<QuestionState>(INITIAL_QUESTION_STATE);
  const hasDraft = clipboardDrafts(jobs).length > 0;
  const formatters = useMemo(() => createFormatters(settings), [settings]);
  const actionBar = useActionBar(settings.actionBar, measured.width);
  const picker = useFolderPicker();
  const notices = useShellNotices({ t, store, save, now: platform.now, size: formatters.size });
  const { saveDeviceSettings } = measured;
  const shape: LayoutState = {
    ...measured,
    saveDeviceSettings: (next) => saveDeviceSettings(next, notices.settingsNotSaved),
  };
  const clipboard = useClipboard(notices.clipboardEvents);
  const dialogs = useShellDialogActions({
    t,
    save,
    saveDeviceSettings: shape.saveDeviceSettings,
    setNotice: notices.setNotice,
    platform,
  });
  const homeFolder = settings.homeFolder ?? null;
  const post = notices.setNotice;
  const detached = useDetachedWindows({ t, windows, store, platform, tabDefaults, homeFolder, post });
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
    homeFolder,
    views: {
      showPlaces: () => menus.setMenu({ kind: "places" }),
      showSurface: surface.show,
      settingsAvailable: !settingsQuery.isError,
      openSettings: dialogs.openSettings,
      openAbout: dialogs.openAbout,
      editPath: signals.editPath,
      focusButtons: (panel) => platform.walkButtons(panel, () => signals.focusList(panel)),
      showInfo: menus.showInfo,
      openContextMenu: menus.openContextMenu,
      openSortMenu: () => menus.setMenu({ kind: "sort" }),
      ...detached,
    },
    beforeRun: signals.clearMessages,
    input: shape.input,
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
  const { setMessage, focusList } = signals;
  const moving = { t, store, run, setMessage, noteTabMove: shell.noteTabMove };
  useNavigation(navigation, { ...moving, backEndsSelection: backEnds });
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
  const panels = usePanelHandlers({ ...moving, focusList, menus });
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
    rowsOfTab,
  };
}
