import type { ErrorBody, FrameJob, JobDto, VfsPathDto } from "@fdash-app/contracts";
import {
  allTabs,
  frameJobs,
  type Keymap,
  NOT_IN_PAGE,
  PANEL_FULL,
  pageKeys,
  pageSettings,
  type Row,
  type TabState,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../core-client-context.tsx";
import type { FramePage } from "../frames/frame-layer.tsx";
import { pagePluginSettings } from "../plugins/page-plugin-settings.ts";
import { pluginSettingsQuery } from "../plugins/plugin-settings-query.ts";
import type { StartPageTask } from "../plugins/use-page-tasks.ts";
import { useDeviceKind } from "../settings/device-kind-context.tsx";
import type { PostMessage } from "../shell/use-status-messages.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { type FrameShellCalls, frameCalls } from "./frame-calls.ts";
import { tabPage } from "./tab-page.ts";
import type { ViewersView } from "./viewers-context.ts";

export interface TabPagesDeps {
  readonly store: WorkspaceStore;
  readonly workspace: WorkspaceState;
  /** The tabs on screen (web-core `tabsOnScreen`). */
  readonly shown: readonly TabState[];
  readonly keymap: Keymap;
  readonly viewers: Pick<ViewersView, "viewerOf" | "pageOf">;
  readonly commandOn: ViewersView["commandOn"];
  readonly runOnTab: ViewersView["run"];
  /** The folders, dialogs and jobs around the pages. */
  readonly shell: {
    /** In a window of its own: what a call answers that needs the panels, which are in the app's window. */
    readonly noPanels: (() => ErrorBody) | null;
    /** `mayOpen`: whether a dialog the command leads to may open when it comes. */
    readonly runOnFile: (
      ...call: [...Parameters<FrameShellCalls["runOnFile"]>, mayOpen: () => boolean]
    ) => ReturnType<FrameShellCalls["runOnFile"]>;
    /** Whether the user is in the page of a tab now (ADR-0045). */
    readonly isAttended: (tabId: string) => boolean;
    /** Answers whether the folder is shown; a full panel is told to the user. */
    readonly openFolder: (path: VfsPathDto) => boolean;
    readonly rowsOfTab: (tabId: string) => readonly Row[] | undefined;
    readonly startTask: StartPageTask;
    /** Every job the core has told of; a new array for every list that came. */
    readonly jobs: readonly JobDto[];
  };
  readonly onNotice: PostMessage;
}

/**
 * The plugins' pages in tabs, viewers and pages of their own, for the frame layer: which page each tab
 * shows, what it starts with and what its calls do. The host of a page keeps the calls it was made with, so
 * they ask for the latest state.
 */
export function useTabPages(deps: TabPagesDeps): readonly FramePage[] {
  const { t, i18n } = useTranslation();
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const device = useDeviceKind();
  const latest = useRef({ ...deps, device });
  latest.current = { ...deps, device };
  const { store, workspace, viewers, keymap, shell } = deps;

  const { jobs } = shell;
  /** Of each plugin, the same array until the next list: the page's host takes every new one for a list that came. */
  const jobsOf = useMemo(() => {
    const byPlugin = new Map<string, readonly FrameJob[]>();
    return (pluginId: string): readonly FrameJob[] => {
      const known = byPlugin.get(pluginId) ?? frameJobs(jobs, pluginId);
      byPlugin.set(pluginId, known);
      return known;
    };
  }, [jobs]);

  const open = allTabs(workspace).flatMap((tab) => {
    const page = tabPage(tab, {
      store,
      viewerOf: viewers.viewerOf,
      pageOf: viewers.pageOf,
      rowsOfTab: (id) => latest.current.shell.rowsOfTab(id),
      nameOfViewer: (file, viewer) => t("viewers.pageName", { file, viewer }),
    });
    return page === undefined ? [] : [page];
  });
  // Kept while a page that reads its plugin's settings is open, so that it hears of a change from anywhere.
  const pluginIds = [...new Set(open.flatMap(({ page }) => (page.settings ? [page.pluginId] : [])))];
  const saved = useQueries({ queries: pluginIds.map((id) => pluginSettingsQuery(client, id)) });
  const settingsOf = (pluginId: string) => {
    const known = saved[pluginIds.indexOf(pluginId)]?.data;
    return known === undefined ? undefined : pageSettings(known, device);
  };

  return open.map(({ tab, page, name, start, calls, onFiles, makeWay }): FramePage => {
    const tabId = tab.id;
    const keys = pageKeys(tab, keymap, (id) => deps.commandOn(tab.id, id) !== undefined);
    const settings = settingsOf(page.pluginId);
    const shown = deps.shown.includes(tab);
    return {
      key: { tabId, page: `${page.id}@${page.pluginVersion}` },
      shown,
      url: client.pluginAssetUrl(page.pluginId, page.pluginVersion, page.page),
      label: name,
      onFocus: () => store.dispatch({ type: "activateTab", tabId }),
      onFiles,
      host: {
        start: {
          ...start,
          pluginId: page.pluginId,
          ...(shell.noPanels === null ? {} : { detached: true as const }),
        },
        context: {
          locale: i18n.language,
          appKeys: [...keys.keys()],
          device,
          shown,
          ...(settings === undefined ? {} : { settings }),
        },
        readsFiles: page.readsFiles,
        renditions: page.renditions,
        settings: page.settings,
        ...(page.tasks ? { jobs: jobsOf(page.pluginId) } : {}),
        calls: frameCalls({
          ...calls,
          client,
          pluginId: page.pluginId,
          settings: pagePluginSettings({
            client,
            queryClient,
            pluginId: page.pluginId,
            device: () => latest.current.device,
          }),
          shell: {
            runOnFile: (...call) => {
              const inPage = () => latest.current.shell.isAttended(tabId);
              if (!inPage()) return NOT_IN_PAGE;
              return latest.current.shell.runOnFile(...call, inPage);
            },
            openFolder: (path) => {
              const { noPanels, openFolder } = latest.current.shell;
              if (noPanels !== null) return noPanels();
              if (makeWay !== undefined) latest.current.runOnTab(tabId, makeWay);
              else store.dispatch({ type: "activateTab", tabId });
              return openFolder(path) ? null : PANEL_FULL;
            },
            startTask: (task) => shell.startTask(tabId, page.pluginId, task),
          },
          showMessage: (level, text) => latest.current.onNotice(text, level === "error" ? "error" : "info"),
        }),
        onKey: (chord) => {
          const commandId = keys.get(chord);
          if (commandId !== undefined) latest.current.runOnTab(tabId, commandId);
        },
      },
    };
  });
}
