/** The workspace model: state, reducer, single layout, trail and stored workspace. */

export { mountsInUse } from "./mounts.ts";
export {
  currentPageIndex,
  type NewTabOptions,
  type Page,
  pages,
  pagesToRender,
  type StripItem,
  shownTabId,
  singleTabStrip,
  snapToPage,
  stripNeighbour,
  stripTabIds,
} from "./single-layout.ts";
export {
  insertionMarker,
  type StripTabBox,
  type TabDropOutcome,
  type TabInsertion,
  tabDropOutcome,
  tabSlotAt,
} from "./tab-move.ts";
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
  folderOf,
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
  type TabSlot,
  type TabState,
  tabFolders,
  type ViewMode,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";
