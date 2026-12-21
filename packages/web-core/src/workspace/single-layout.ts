/**
 * The single layout's view of the workspace (brief 11.2 and 11.7 items 1 and 2). The model keeps
 * its two panels; the single layout shows them as one tab strip (the first panel's tabs, a
 * separator, the second panel's tabs) and as horizontally paged tabs framed by two phantom pages,
 * "Bookmarks" before the first tab and "New tab" after the last. Nothing here changes the panels'
 * structure, so switching back to the dual layout shows both panels as they were.
 */
import type { NewTabStart } from "../layout/device-settings.ts";
import {
  activeTab,
  canOpenTab,
  type PanelIndex,
  type TabDefaults,
  type TabLocation,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

export type StripItem =
  | { readonly kind: "tab"; readonly tabId: string; readonly panel: PanelIndex }
  | { readonly kind: "separator" };

/** The single tab strip: the first panel's tabs, a separator, the second panel's tabs. */
export function singleTabStrip(workspace: WorkspaceState): readonly StripItem[] {
  const [first, second] = workspace.panels;
  return [
    ...first.tabs.map((tab): StripItem => ({ kind: "tab", tabId: tab.id, panel: 0 })),
    { kind: "separator" },
    ...second.tabs.map((tab): StripItem => ({ kind: "tab", tabId: tab.id, panel: 1 })),
  ];
}

/** The tab the single layout shows: the active panel's active tab. */
export function shownTabId(workspace: WorkspaceState): string {
  return activeTab(workspace).id;
}

/** Ids of the strip's tabs in order. */
export function stripTabIds(workspace: WorkspaceState): readonly string[] {
  return singleTabStrip(workspace).flatMap((item) => (item.kind === "tab" ? [item.tabId] : []));
}

/**
 * The tab `step` places away from the shown one along the strip, wrapping around (previous and
 * next tab in the single layout cross from one panel to the other).
 */
export function stripNeighbour(workspace: WorkspaceState, step: number): string {
  const tabs = stripTabIds(workspace);
  const index = tabs.indexOf(shownTabId(workspace));
  const count = tabs.length;
  return tabs[(((index + step) % count) + count) % count] ?? shownTabId(workspace);
}

export type Page =
  | { readonly kind: "bookmarks" }
  | { readonly kind: "tab"; readonly tabId: string; readonly panel: PanelIndex }
  | { readonly kind: "newTab" };

/** What the pager shows besides the tabs: the phantom "Bookmarks" page or the shown tab. */
export interface PagerView {
  readonly bookmarksShown: boolean;
}

export const INITIAL_PAGER_VIEW: PagerView = { bookmarksShown: false };

/** The pager on its "Bookmarks" page (a swipe, or `bookmarks.show` on the single layout). */
export const BOOKMARKS_PAGER_VIEW: PagerView = { bookmarksShown: true };

/**
 * The pages in order: "Bookmarks", every tab as in the strip, "New tab" (left out while the active
 * panel holds the most tabs it may, {@link canOpenTab}).
 */
export function pages(workspace: WorkspaceState): readonly Page[] {
  const tabs = singleTabStrip(workspace).flatMap((item): Page[] => (item.kind === "tab" ? [item] : []));
  const newTab: Page[] = canOpenTab(workspace, workspace.activePanel) ? [{ kind: "newTab" }] : [];
  return [{ kind: "bookmarks" }, ...tabs, ...newTab];
}

/** Index of the page in view: "Bookmarks" while shown, else the shown tab. */
export function currentPageIndex(workspace: WorkspaceState, view: PagerView): number {
  if (view.bookmarksShown) return 0;
  const id = shownTabId(workspace);
  return pages(workspace).findIndex((page) => page.kind === "tab" && page.tabId === id);
}

/**
 * The pages to render: the page in view and its direct neighbours (brief 11.7 item 1), with their
 * indexes in {@link pages}.
 */
export function pagesToRender(
  workspace: WorkspaceState,
  view: PagerView,
): readonly { readonly index: number; readonly page: Page }[] {
  const all = pages(workspace);
  const current = currentPageIndex(workspace, view);
  return all.map((page, index) => ({ index, page })).filter(({ index }) => Math.abs(index - current) <= 1);
}

export interface NewTabOptions {
  readonly newTabId: () => string;
  readonly tabDefaults: TabDefaults;
  readonly newTabStart: NewTabStart;
  /** The home root's location; `null` (the roots overview) when no home is set. */
  readonly home: TabLocation;
}

/**
 * The pager snapped to page `index`: a tab becomes the shown (active) tab; "Bookmarks" is shown
 * without changing tabs; "New tab" opens a tab in the active panel (a copy of the current folder
 * or the home root, per device setting) and shows it, so a new "New tab" page follows it.
 */
export function snapToPage(
  workspace: WorkspaceState,
  index: number,
  options: NewTabOptions,
): { readonly actions: readonly WorkspaceAction[]; readonly view: PagerView } {
  const page = pages(workspace)[index];
  const shown = { bookmarksShown: false };
  switch (page?.kind) {
    case undefined:
      return { actions: [], view: { bookmarksShown: false } };
    case "bookmarks":
      return { actions: [], view: BOOKMARKS_PAGER_VIEW };
    case "tab":
      return { actions: [{ type: "activateTab", tabId: page.tabId }], view: shown };
    case "newTab": {
      const location = options.newTabStart === "homeRoot" ? options.home : activeTab(workspace).location;
      const action: WorkspaceAction = {
        type: "openTab",
        panel: workspace.activePanel,
        id: options.newTabId(),
        location,
        defaults: options.tabDefaults,
      };
      return { actions: [action], view: shown };
    }
  }
}
