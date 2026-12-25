/** What is done with the tabs of plugins' pages: open, hand files over, keep what the page saved. */
import type { ViewState } from "@fdash-app/contracts";
import type { TabPlaceContext } from "../../commands/tab-place.ts";
import { activeTab, findTab } from "../../workspace/workspace-state.ts";
import { type OpenBesideContext, openBeside } from "../open-beside.ts";
import { type PageData, type PageFile, pageData, withPage } from "./page-kind.ts";

export type OpenPageContext = Omit<OpenBesideContext, "layout"> & Partial<Pick<OpenBesideContext, "layout">>;

/**
 * Opens a page in a new tab, always a new one, as each has its own files, beside the active one
 * (`openBeside`). A panel that is full says so, opens nothing and the answer is false.
 */
export function openPage(context: OpenPageContext, page: Omit<PageData, "opener" | "state">): boolean {
  const opener = activeTab(context.workspace);
  const kind = withPage({ ...page, opener: opener.id, state: null });
  return openBeside({ ...context, layout: context.layout ?? "dual" }, opener, kind);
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
