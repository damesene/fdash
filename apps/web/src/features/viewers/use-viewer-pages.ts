import type { PluginSettingsResponseDto } from "@fdash-app/contracts";
import {
  allTabs,
  findTab,
  followShownFile,
  type Keymap,
  pageKeys,
  type Row,
  saveViewState,
  type TabState,
  viewedName,
  viewerData,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { useQueries } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../core-client-context.tsx";
import type { FramePage } from "../frames/frame-layer.tsx";
import { pluginSettingsKey } from "../plugins/use-plugin-settings.ts";
import type { PostMessage } from "../shell/use-status-messages.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { type FrameShellCalls, frameCalls } from "./frame-calls.ts";
import type { useViewers } from "./use-viewers.ts";
import type { ViewersView } from "./viewers-context.ts";

export interface ViewerPagesDeps {
  readonly store: WorkspaceStore;
  readonly workspace: WorkspaceState;
  /** The tabs on screen (web-core `tabsOnScreen`). */
  readonly shown: readonly TabState[];
  readonly keymap: Keymap;
  readonly viewers: Pick<ReturnType<typeof useViewers>, "viewerOf">;
  /** The active viewer covers the window. */
  readonly fullWindow: boolean;
  readonly runOnTab: ViewersView["run"];
  /** The folders, dialogs and jobs around the pages; `null` in a window of its own, which has none. */
  readonly shell:
    | (FrameShellCalls & { readonly rowsOfTab: (tabId: string) => readonly Row[] | undefined })
    | null;
  readonly onNotice: PostMessage;
}

/**
 * The pages of the viewers' tabs, for the frame layer: which page each tab shows, its file and what its
 * calls do. The host of a page keeps the calls it was made with, so they ask for the latest state.
 */
export function useViewerPages(deps: ViewerPagesDeps): readonly FramePage[] {
  const { t, i18n } = useTranslation();
  const client = useCoreClient();
  const latest = useRef(deps);
  latest.current = deps;
  const { store, workspace, viewers, keymap } = deps;

  const open = allTabs(workspace).flatMap((tab) => {
    const data = viewerData(tab);
    const viewer = data === undefined ? undefined : viewers.viewerOf(data.viewerId);
    return data === undefined || viewer === undefined ? [] : [{ tab, data, viewer }];
  });
  // Settings saved in the app are in the query cache; nothing is asked for here (a page asks itself).
  const pluginIds = [...new Set(open.map(({ viewer }) => viewer.pluginId))];
  const saved = useQueries({
    queries: pluginIds.map((id) => ({
      queryKey: pluginSettingsKey(id),
      queryFn: (): Promise<PluginSettingsResponseDto> => Promise.reject(new Error("Never asked for here")),
      enabled: false,
    })),
  });
  const settingsOf = (pluginId: string) => saved[pluginIds.indexOf(pluginId)]?.data?.values;

  return open.map(({ tab, data, viewer }): FramePage => {
    const tabId = tab.id;
    const keys = pageKeys(tab, keymap);
    const settings = viewer.settings ? settingsOf(viewer.pluginId) : undefined;
    return {
      key: { tabId, page: `${viewer.id}@${viewer.pluginVersion}` },
      shown: deps.shown.includes(tab),
      overWindow: deps.fullWindow,
      url: client.pluginAssetUrl(viewer.pluginId, viewer.pluginVersion, viewer.page),
      label: t("viewers.pageName", { file: viewedName(data), viewer: viewer.title }),
      onFocus: () => store.dispatch({ type: "activateTab", tabId }),
      host: {
        start: {
          pluginId: viewer.pluginId,
          slot: "viewer",
          file: { path: data.path, displayName: viewedName(data) },
          ...(data.state === null ? {} : { state: data.state }),
          ...(deps.shell === null ? { detached: true as const } : {}),
        },
        context: {
          locale: i18n.language,
          appKeys: [...keys.keys()],
          ...(settings === undefined ? {} : { settings }),
        },
        readsFiles: viewer.readsFiles,
        renditions: viewer.renditions,
        settings: viewer.settings,
        calls: frameCalls({
          client,
          pluginId: viewer.pluginId,
          file: () => {
            const now = findTab(store.getState(), tabId);
            return (now === undefined ? undefined : viewerData(now)?.path) ?? data.path;
          },
          shell:
            deps.shell === null
              ? { refusal: t("viewers.needsMainWindow") }
              : {
                  runOnFile: (...call) => latest.current.shell?.runOnFile(...call),
                  openFolder: (path) => {
                    latest.current.runOnTab(tabId, "viewer.close");
                    latest.current.shell?.openFolder(path);
                  },
                },
          showMessage: (level, text) => latest.current.onNotice(text, level === "error" ? "error" : "info"),
          showing: (path) =>
            followShownFile(
              {
                workspace: store.getState(),
                dispatch: store.dispatch,
                rowsOfTab: (id) => latest.current.shell?.rowsOfTab(id),
              },
              tabId,
              path,
            ),
          saveState: (path, state) =>
            saveViewState({ workspace: store.getState(), dispatch: store.dispatch }, tabId, {
              viewerId: data.viewerId,
              path,
              state,
            }),
        }),
        onKey: (chord) => {
          const commandId = keys.get(chord);
          if (commandId !== undefined) latest.current.runOnTab(tabId, commandId);
        },
      },
    };
  });
}
