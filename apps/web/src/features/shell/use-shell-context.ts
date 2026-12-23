import {
  formatPathText,
  type JobDto,
  type PluginDto,
  type RootDto,
  type VfsPathDto,
} from "@fdash-app/contracts";
import {
  activeTab,
  BROWSE_COMMANDS,
  CLIPBOARD_COMMANDS,
  type ClipboardActions,
  CommandRegistry,
  type CoreClientError,
  chooseQuestion,
  DISCARD_JOB_COMMAND,
  FILE_COMMANDS,
  folderOf,
  followShownFile,
  type InputMode,
  isWritableLocation,
  JOB_COMMANDS,
  type JobActionKind,
  type Layout,
  type MenuScope,
  navigateIn,
  type Platform,
  type QuestionState,
  type Row,
  restartAttention,
  SHELL_COMMANDS,
  START_JOB_COMMAND,
  STATUS_COMMANDS,
  TAB_MENU_COMMANDS,
  type TabDefaults,
  VIEWER_COMMANDS,
} from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { type RefObject, useCallback, useMemo, useRef } from "react";
import type { AppContext } from "../../ui/app-shell-parts.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { errorText } from "../errors/error-text.ts";
import type { useFileActions } from "../files/use-file-actions.ts";
import type { useFolderPicker } from "../folder-picker/use-folder-picker.ts";
import { jobName } from "../jobs/job-label-text.ts";
import { downloadFile, mountFile } from "../panel/open-file.ts";
import { listingQueryKey, rootsQueryKey } from "../panel/use-panel-view.ts";
import { pluginsQueryKey } from "../plugins/plugin-keys.ts";
import { usePlugins } from "../plugins/use-plugins.ts";
import type { SettingsPatch } from "../settings/use-settings.ts";
import { useRestartActions, useRestartState } from "../system/use-restart.ts";
import { useViewers } from "../viewers/use-viewers.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { tabMoveText } from "./tab-move-text.ts";
import type { StatusMessages } from "./use-status-messages.ts";

type Rows = readonly [readonly Row[], readonly Row[]];

/**
 * What a run may add to the context: the draft, tab set, tab, job or module item it targets, a
 * context menu's scope.
 */
export type RunExtra = Partial<Pick<AppContext, "targetTabId" | "targetJobId" | "targetItem" | "menuScope">>;

/** What the command context is built from: the shell's features and state. */
export interface ShellContextDeps {
  readonly t: TFunction;
  readonly store: WorkspaceStore;
  readonly platform: Platform;
  readonly layout: Layout;
  readonly tabDefaults: TabDefaults;
  readonly rowsRef: RefObject<Rows>;
  readonly pageSizes: RefObject<[number, number]>;
  readonly roots: readonly RootDto[];
  readonly files: ReturnType<typeof useFileActions>;
  readonly picker: ReturnType<typeof useFolderPicker>;
  readonly clipboard: ClipboardActions;
  readonly jobs: readonly JobDto[];
  readonly runJobAction: (jobId: string, action: JobActionKind) => Promise<CoreClientError | null>;
  readonly toggleJobs: () => void;
  readonly toggleJobsPin: () => void;
  readonly showJob: (jobId: string) => void;
  readonly dismissJobCard: (jobId: string) => void;
  /** The jobs list row that has keyboard focus: keys run job commands on its job. */
  readonly focusedJobId: string | undefined;
  /** Opens the jobs list (an error in the status line is about a job). */
  readonly openJobs: () => void;
  /** The status line's message, which `STATUS_COMMANDS` open or dismiss. */
  readonly status: StatusMessages;
  readonly setQuestions: (update: (state: QuestionState) => QuestionState) => void;
  readonly saveSettingsPatch: (patch: SettingsPatch, done: string) => void;
  /** The user's home folder (settings), which Go home opens; `null` while none is set. */
  readonly homeFolder: VfsPathDto | null;
  readonly showPlaces: () => void;
  readonly showPlacesDrawer: () => void;
  readonly settingsAvailable: boolean;
  readonly openSettings: () => void;
  readonly openAbout: () => void;
  readonly editPath: (panel: 0 | 1) => void;
  /** Shows the properties of the selection (or the cursor item) of the active tab. */
  readonly showInfo: (scope: MenuScope) => void;
  /** Opens the file context menu at the active panel's cursor row (Shift+F10). */
  readonly openContextMenu: () => void;
  /** Opens the Sort menu (`view.sortMenu` from More). */
  readonly openSortMenu: () => void;
  /** Runs before every command: panel messages end. */
  readonly beforeRun: () => void;
  /** The input `decideInput` decided: commands read it, plugin commands are told it (`pointer`). */
  readonly input: InputMode;
}

/**
 * The command context (brief 11.1: commands, not handlers in components): every command the
 * registry runs sees the workspace and the services of the shell through `AppContext`. `run`
 * executes a command by id with the latest context, from keys, buttons, menus and gestures alike.
 */
export function useShellContext(deps: ShellContextDeps) {
  const queryClient = useQueryClient();
  const registry = useMemo(() => {
    const commands = new CommandRegistry<AppContext>();
    for (const command of [
      ...BROWSE_COMMANDS,
      ...FILE_COMMANDS,
      ...JOB_COMMANDS,
      ...CLIPBOARD_COMMANDS,
      START_JOB_COMMAND,
      DISCARD_JOB_COMMAND,
      ...TAB_MENU_COMMANDS,
      ...SHELL_COMMANDS,
      ...STATUS_COMMANDS,
      ...VIEWER_COMMANDS,
    ])
      commands.register(command);
    return commands;
  }, []);
  const { t, store, platform, roots, files, picker } = deps;

  const client = useCoreClient();
  const restart = useRestartState();
  const restartActions = useRestartActions((error) =>
    deps.status.post(t("plugins.adminFailed", { message: errorText(t, error) }), "error"),
  );
  const isWritable = (path: VfsPathDto) => isWritableLocation(roots, path);
  const openFolderHere = useCallback(
    (path: VfsPathDto) => {
      const workspace = store.getState();
      navigateIn(
        { workspace, dispatch: store.dispatch, newTabId: store.newTabId },
        workspace.activePanel,
        path,
      );
    },
    [store],
  );
  const mount = useCallback(
    (path: VfsPathDto) =>
      mountFile(client, path, {
        openFolder: openFolderHere,
        fail: (error) => deps.status.post(t("mounts.openFailed", { message: errorText(t, error) }), "error"),
        // The shared plugin list (loaded once, refreshed on `plugins.changed`): no request here.
        plugins: queryClient.getQueryData<readonly PluginDto[]>(pluginsQueryKey),
      }),
    [client, openFolderHere, deps.status.post, t, queryClient],
  );
  const download = useCallback(
    (path: VfsPathDto) => downloadFile(client, path, (url) => platform.download(url)),
    [platform, client],
  );

  // A plugin command may open a folder: in the active panel, like opening it from the list.
  const plugins = usePlugins({
    t,
    registry,
    setNotice: deps.status.post,
    openFolder: openFolderHere,
    pointer: deps.input,
  });
  const viewers = useViewers({
    t,
    plugins: plugins.list,
    input: deps.input,
    saveDefaultViewers: (defaultViewers, done) => deps.saveSettingsPatch({ defaultViewers }, done),
    download,
    onShowing: (path) =>
      followShownFile(
        {
          workspace: store.getState(),
          dispatch: store.dispatch,
          rowsOf: (panel) => deps.rowsRef.current[panel],
        },
        path,
      ),
    setNotice: deps.status.post,
  });

  const context = (): AppContext => ({
    layout: deps.layout,
    input: deps.input,
    workspace: store.getState(),
    dispatch: store.dispatch,
    newTabId: store.newTabId,
    tabDefaults: deps.tabDefaults,
    rowsOf: (panel) => deps.rowsRef.current[panel],
    pageSize: deps.pageSizes.current[store.getState().activePanel],
    mountFile: mount,
    downloadFile: download,
    refresh: async (panel) => {
      const location = folderOf(activeTab(store.getState(), panel));
      const queryKey = location === null ? rootsQueryKey : listingQueryKey(formatPathText(location));
      await queryClient.invalidateQueries({ queryKey });
      return queryClient.getQueryState(queryKey)?.status === "success";
    },
    reloaded: (location) =>
      deps.status.post(
        location === null
          ? t("panel.rootsReloaded")
          : t("panel.reloaded", { path: formatPathText(location) }),
      ),
    noteTabMove: (note) => {
      const { text, kind } = tabMoveText(t, note);
      deps.status.post(text, kind);
    },
    editPath: deps.editPath,
    showInfo: deps.showInfo,
    openContextMenu: deps.openContextMenu,
    openSortMenu: deps.openSortMenu,
    isWritable,
    requestAction: files.request,
    askTarget: ({ mode, items }) =>
      void picker
        .pick({ title: t(mode === "copy" ? "picker.copyTitle" : "picker.moveTitle"), canChoose: isWritable })
        .then((targetDir) => {
          if (targetDir !== null) files.request({ kind: "transfer", mode, items, targetDir });
        }),
    uploading: files.uploading !== null || files.uploadAsked,
    jobs: deps.jobs,
    clipboard: deps.clipboard,
    toggleJobs: deps.toggleJobs,
    toggleJobsPin: deps.toggleJobsPin,
    showJob: deps.showJob,
    dismissJobCard: deps.dismissJobCard,
    focusedJobId: deps.focusedJobId,
    // Commands only ask whether a posted error shows; standing messages are not dismissed.
    statusMessage: deps.status.message([]),
    openStatusMessage: () => {
      deps.openJobs();
      deps.status.dismiss();
    },
    dismissStatusMessage: deps.status.dismiss,
    answerJob: (jobId) => {
      const job = deps.jobs.find((known) => known.id === jobId);
      if (job !== undefined) deps.setQuestions((state) => chooseQuestion(state, job));
    },
    runJobAction: (jobId, action) => {
      void deps.runJobAction(jobId, action).then((error) => {
        if (error !== null)
          deps.status.post(t("jobs.actionFailed", { message: errorText(t, error) }), "error");
      });
    },
    invokePluginCommand: plugins.invoke,
    viewers: viewers.controls,
    showJobReport: (jobId) => {
      const job = deps.jobs.find((known) => known.id === jobId);
      if (job !== undefined) plugins.showReport(jobId, jobName(t, job.label));
    },
    reviewJobPlan: (_jobId, planId) => plugins.reviewPlan(planId),
    setHome: (path) => deps.saveSettingsPatch({ homeFolder: path }, t("tabMenu.homeSet")),
    homeFolder: deps.homeFolder,
    showPlaces: deps.showPlaces,
    showPlacesDrawer: deps.showPlacesDrawer,
    settingsAvailable: deps.settingsAvailable,
    openSettings: deps.openSettings,
    openAbout: deps.openAbout,
    restartPending: restartAttention(restart.data),
    restartScheduled: restart.data?.status === "scheduled",
    cancelRestart: restartActions.cancel,
    copyPath: (path) =>
      void platform
        .copyText(formatPathText(path))
        .then((copied) => deps.status.post(copied ? t("pathMenu.copied") : t("pathMenu.copyFailed"))),
  });
  const contextRef = useRef(context);
  contextRef.current = context;

  const beforeRun = useRef(deps.beforeRun);
  beforeRun.current = deps.beforeRun;
  const run = useCallback(
    (commandId: string, extra: RunExtra = {}) => {
      beforeRun.current();
      void registry.execute(commandId, { ...contextRef.current(), ...extra });
    },
    [registry],
  );

  // A plugin page's command runs on the page's file, with the layout like one from the file menu.
  const { invoke } = plugins;
  const runOnFile = useCallback(
    (pluginId: string, commandId: string, file: VfsPathDto) =>
      invoke({ pluginId, commandId, request: { selection: [file], layout: deps.layout } }),
    [invoke, deps.layout],
  );

  return {
    registry,
    context,
    contextRef,
    run,
    /** Whether a command can run in the current context (keys left to the browser otherwise). */
    isEnabled: (commandId: string) => registry.isEnabled(commandId, contextRef.current()),
    isWritable,
    downloadFile: download,
    openFolder: openFolderHere,
    plugins,
    viewers,
    runOnFile,
    /** Has the browser download a URL (feature modules' downloads). */
    download: platform.download.bind(platform),
  };
}
