/** What is done with the tabs of plugins' pages: open, hand files over, keep what the page saved. */
import type { ViewState } from "@fdash-app/contracts";
import type { TabPlaceContext } from "../../commands/tab-place.ts";
import type { Layout } from "../../layout/layout-policy.ts";
import { activeTab, canOpenTab, findTab } from "../../workspace/workspace-state.ts";
import { type PageData, type PageFile, pageData, withPage } from "./page-kind.ts";

export interface OpenPageContext
  extends Pick<TabPlaceContext, "workspace" | "dispatch" | "newTabId" | "noteTabMove"> {
  readonly layout?: Layout;
}

/**
 * Opens a page in a new tab, always a new one, as each has its own files: at the end of the inactive
 * panel, so the list it was opened from stays in view, and in the single layout, which shows one tab,
 * right behind the active one. A panel that is full says so, opens nothing and the answer is false.
 */
export function openPage(context: OpenPageContext, page: Omit<PageData, "opener" | "state">): boolean {
  const { workspace, dispatch } = context;
  const { activePanel, panels } = workspace;
  const opener = activeTab(workspace);
  const single = context.layout === "single";
  const panel = single ? activePanel : activePanel === 0 ? 1 : 0;
  if (!canOpenTab(workspace, panel)) {
    context.noteTabMove?.({ kind: "full", panel });
    return false;
  }
  const { tabs } = panels[panel];
  const index = single ? tabs.indexOf(opener) + 1 : tabs.length;
  const kind = withPage({ ...page, opener: opener.id, state: null });
  dispatch({ type: "addTab", id: context.newTabId(), kind, slot: { panel, index } });
  return true;
}

/** Keeps what the page `pageId` saved with its tab. From its first state on, the files are the page's matter. */
export function savePageState(
  { workspace, dispatch }: Pick<TabPlaceContext, "workspace" | "dispatch">,
  tabId: string,
  pageId: string,
  state: ViewState,
): void {
  const tab = findTab(workspace, tabId);
  const data = tab === undefined ? undefined : pageData(tab);
  if (data === undefined || data.pageId !== pageId) return;
  const kind = withPage({ ...data, state, files: state === null ? data.files : null });
  dispatch({ type: "setTabKind", tabId, kind });
}

/**
 * Keeps files dropped on a page with those it was opened with, so it has them all when it is loaded again. A
 * page with a saved state gets the state then, so it saves the new ones itself.
 */
export function handFiles(
  { workspace, dispatch }: Pick<TabPlaceContext, "workspace" | "dispatch">,
  tabId: string,
  files: readonly PageFile[],
): void {
  const tab = findTab(workspace, tabId);
  const data = tab === undefined ? undefined : pageData(tab);
  if (data === undefined || data.state !== null) return;
  dispatch({
    type: "setTabKind",
    tabId,
    kind: withPage({ ...data, files: [...(data.files ?? []), ...files] }),
  });
}
