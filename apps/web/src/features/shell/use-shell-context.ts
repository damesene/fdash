import { formatPathText, type PluginDto, type RootDto, type VfsPathDto } from "@fdash-app/contracts";
import {
  activeTab,
  type ClipboardActions,
  folderOf,
  type InputMode,
  isWritableLocation,
  type Layout,
  navigateIn,
  type Platform,
  type PluginCall,
  type Row,
  restartAttention,
  runPluginCommand,
  type TabDefaults,
  type TabMoveNote,
  viewedName,
} from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useMemo, useRef } from "react";
import type { AppContext } from "../../ui/app-shell-parts.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { errorText } from "../errors/error-text.ts";
import type { useFileActions } from "../files/use-file-actions.ts";
import type { useFolderPicker } from "../folder-picker/use-folder-picker.ts";
import { downloadFile, mountFile } from "../panel/open-file.ts";
import { listingQueryKey, rootsQueryKey } from "../panel/use-panel-view.ts";
import { pluginsQueryKey } from "../plugins/plugin-keys.ts";
import { usePlugins } from "../plugins/use-plugins.ts";
import type { SettingsPatch } from "../settings/use-settings.ts";
import { useRestartActions, useRestartState } from "../system/use-restart.ts";
import type { ViewerWindow } from "../viewers/use-viewer-window.ts";
import { useViewers } from "../viewers/use-viewers.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { coreCommandRegistry } from "./core-commands.ts";
import { type JobContextDeps, jobContext } from "./job-context.ts";
import type { ShellViews } from "./shell-views.ts";
import { tabMoveText } from "./tab-move-text.ts";

type Rows = readonly [readonly Row[], readonly Row[]];

/**
 * What a run may add to the context: the draft, tab set, tab, job or module item it targets, a
 * context menu's scope.
 */
export type RunExtra = Partial<Pick<AppContext, "targetTabId" | "targetJobId" | "targetItem" | "menuScope">>;

/** What the command context is built from: the shell's features and state. */
export interface ShellContextDeps extends Omit<JobContextDeps, "plugins"> {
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
  readonly saveSettingsPatch: (patch: SettingsPatch, done: string) => void;
  /** The user's home folder (settings), which Go home opens; `null` while none is set. */
  readonly homeFolder: VfsPathDto | null;
  /** The shell's own views commands open (menus, dialogs, a layout's drawer). */
  readonly views: ShellViews;
  /** Runs before every command: panel messages end. */
  readonly beforeRun: () => void;
  /** The input `decideInput` decided: commands read it, plugin commands are told it (`pointer`). */
  readonly input: InputMode;
  /** The form a viewer opens in. */
  readonly viewerWindow: Pick<ViewerWindow, "control" | "opened">;
}

/**
 * The command context (brief 11.1: commands, not handlers in components): every command the
 * registry runs sees the workspace and the services of the shell through `AppContext`. `run`
 * executes a command by id with the latest context, from keys, buttons, menus and gestures alike.
 */
export function useShellContext(deps: ShellContextDeps) {
  const queryClient = useQueryClient();
  const registry = useMemo(coreCommandRegistry, []);
  const { t, store, platform, roots, files, picker } = deps;

  const client = useCoreClient();
  const restart = useRestartState();
  const restartActions = useRestartActions((error) =>
    deps.status.post(t("plugins.adminFailed", { message: errorText(t, error) }), "error"),
  );
  const isWritable = (path: VfsPathDto) => isWritableLocation(roots, path);
  const { post } = deps.status;
  const noteTabMove = useCallback(
    (note: TabMoveNote) => {
      const { text, kind } = tabMoveText(t, note);
      post(text, kind);
    },
    [t, post],
  );
  const openFolderHere = useCallback(
    (path: VfsPathDto) => {
      const workspace = store.getState();
      return navigateIn(
        {
          workspace,
          dispatch: store.dispatch,
          newTabId: store.newTabId,
          tabDefaults: store.tabDefaults,
          noteTabMove,
        },
        workspace.activePanel,
        path,
      );
    },
    [store, noteTabMove],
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
    store,
    openContext: () => ({ ...contextRef.current(), layout: deps.layout }),
    viewerWindow: deps.viewerWindow,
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
    noteTabMove,
    isWritable,
    requestAction: files.request,
    askTarget: ({ mode, items }) =>
      void picker
        .pick({ title: t(mode === "copy" ? "picker.copyTitle" : "picker.moveTitle"), canChoose: isWritable })
        .then((targetDir) => {
          if (targetDir !== null) files.request({ kind: "transfer", mode, items, targetDir });
        }),
    uploading: files.uploading !== null || files.uploadAsked,
    ...jobContext({ ...deps, plugins }),
    ...deps.views,
    clipboard: deps.clipboard,
    invokePluginCommand: plugins.invoke,
    viewers: viewers.controls,
    setHome: (path) => deps.saveSettingsPatch({ homeFolder: path }, t("tabMenu.homeSet")),
    homeFolder: deps.homeFolder,
    restartPending: restartAttention(restart.data),
    restartScheduled: restart.data?.status === "scheduled",
    cancelRestart: restartActions.cancel,
    copyPath: (path) =>
      void platform
        .copyText(formatPathText(path))
        .then((copied) => deps.status.post(copied ? t("pathMenu.copied") : t("pathMenu.copyFailed"))),
  });
  const pluginList = useRef(plugins.list);
  pluginList.current = plugins.list;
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

  // A plugin page's command runs on the file it shows, like one from the file menu. `mayOpen`: whether the user is
  // still in the page when it leads to a dialog.
  const { invokeForPage } = plugins;
  const runOnFile = useCallback(
    (pluginId: string, commandId: string, file: VfsPathDto | undefined, mayOpen: () => boolean) => {
      const items =
        file === undefined
          ? []
          : [{ path: file, displayName: viewedName({ path: file }), kind: "file" as const }];
      const invokePluginCommand = (call: PluginCall) => invokeForPage(call, mayOpen);
      const forPage = { ...contextRef.current(), invokePluginCommand };
      return runPluginCommand(forPage, pluginList.current, { pluginId, commandId }, items, null);
    },
    [invokeForPage],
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
    noteTabMove,
    plugins,
    viewers,
    runOnFile,
    /** Has the browser download a URL (feature modules' downloads). */
    download: platform.download.bind(platform),
  };
}
