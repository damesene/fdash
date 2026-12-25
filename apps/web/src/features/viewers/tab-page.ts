import {
  findTab,
  followShownFile,
  handFiles,
  type PageFile,
  pageData,
  type Row,
  savePageState,
  saveViewState,
  type TabState,
  type ViewerOption,
  viewedName,
  viewerData,
} from "@fdash-app/web-core";
import type { FrameHostOptions } from "../frames/use-frame-host.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import type { FrameCallDeps } from "./frame-calls.ts";
import type { ViewersView } from "./viewers-context.ts";

/** The page a tab shows, with what differs between a viewer and a page of a plugin's own. */
export interface TabPage {
  readonly tab: TabState;
  readonly page: ViewerOption;
  /** The name of the page's frame. */
  readonly name: string;
  readonly start: Omit<FrameHostOptions["start"], "pluginId" | "detached">;
  readonly calls: Pick<FrameCallDeps, "file" | "showing" | "saveState">;
  /** Files were dropped on it. */
  readonly onFiles: (files: readonly PageFile[]) => void;
  /** The command that makes way for a folder the page opens; none for a page that stays. */
  readonly makeWay: string | undefined;
}

export interface TabPageDeps extends Pick<ViewersView, "viewerOf" | "pageOf"> {
  readonly store: WorkspaceStore;
  readonly rowsOfTab: (tabId: string) => readonly Row[] | undefined;
  readonly nameOfViewer: (file: string, viewer: string) => string;
}

/** `undefined` for a tab without a page: a folder, or one whose plugin is gone. */
export function tabPage(tab: TabState, deps: TabPageDeps): TabPage | undefined {
  return viewerPage(tab, deps) ?? ownPage(tab, deps);
}

function viewerPage(
  tab: TabState,
  { store, viewerOf, rowsOfTab, nameOfViewer }: TabPageDeps,
): TabPage | undefined {
  const data = viewerData(tab);
  const viewer = data === undefined ? undefined : viewerOf(data.viewerId);
  if (data === undefined || viewer === undefined) return undefined;
  const { viewerId } = data;
  const context = () => ({ workspace: store.getState(), dispatch: store.dispatch });
  return {
    tab,
    page: viewer,
    name: nameOfViewer(viewedName(data), viewer.title),
    start: {
      slot: "viewer",
      file: { path: data.path, displayName: viewedName(data) },
      ...(data.state === null ? {} : { state: data.state }),
    },
    calls: {
      file: () => {
        const now = findTab(store.getState(), tab.id);
        return (now === undefined ? undefined : viewerData(now)?.path) ?? data.path;
      },
      showing: (path) => followShownFile({ ...context(), rowsOfTab }, tab.id, path),
      saveState: (path, state) => {
        if (path !== undefined) saveViewState(context(), tab.id, { viewerId, path, state });
      },
    },
    // A viewer shows one file and is no place to drop others.
    onFiles: () => undefined,
    makeWay: "viewer.close",
  };
}

function ownPage(tab: TabState, { store, pageOf }: TabPageDeps): TabPage | undefined {
  const data = pageData(tab);
  const page = data === undefined ? undefined : pageOf(data.pageId);
  if (data === undefined || page === undefined) return undefined;
  return {
    tab,
    page,
    name: data.title,
    start: {
      slot: "tab",
      ...(data.files === null ? {} : { files: data.files }),
      ...(data.state === null ? {} : { state: data.state }),
    },
    calls: {
      file: () => undefined,
      // `FrameHost` refuses the call: only a viewer shows a file.
      showing: () => undefined,
      saveState: (_path, state) =>
        savePageState({ workspace: store.getState(), dispatch: store.dispatch }, tab.id, data.pageId, state),
    },
    onFiles: (files) => handFiles({ workspace: store.getState(), dispatch: store.dispatch }, tab.id, files),
    makeWay: undefined,
  };
}
