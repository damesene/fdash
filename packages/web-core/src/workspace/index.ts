/** The workspace model: state, reducer, single layout, trail and stored workspace. */

export { mountsInUse } from "./mounts.ts";
export {
  BOOKMARKS_PAGER_VIEW,
  currentPageIndex,
  INITIAL_PAGER_VIEW,
  type NewTabOptions,
  type Page,
  type PagerView,
  pages,
  pagesToRender,
  type StripItem,
  shownTabId,
  singleTabStrip,
  snapToPage,
  stripNeighbour,
  stripTabIds,
} from "./single-layout.ts";
export { isWithin } from "./trail.ts";
export { HISTORY_LIMIT, workspaceReducer } from "./workspace.ts";
export * from "./workspace-layout.ts";
export {
  activeTab,
  allTabs,
  canCloseTab,
  createTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type EntryNameDto,
  findTab,
  type NewTab,
  type PanelIndex,
  type PanelState,
  panelOf,
  type SelectMode,
  type SortKey,
  type SortSpec,
  sameLocation,
  sameName,
  type TabDefaults,
  type TabLocation,
  type TabState,
  type ViewMode,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";
