/**
 * The workspace model (brief 11.2): two panels, each with tabs; each tab shows a folder with its own
 * history, cursor, selection, sort and view options. Pure data: React renders it, commands change it
 * through `workspaceReducer` (workspace.ts), and it is serialisable for tab sets and for the single
 * layout (M4). This module holds the shapes, constructors and queries.
 */
import { MAX_TABS_PER_PANEL, type VfsPathDto } from "@fdash-app/contracts";
import {
  FOLDER_KIND,
  type FolderData,
  newFolderData,
  type SortSpec,
  type TabDefaults,
  type ViewMode,
} from "../tab-kinds/folder/index.ts";
import { kindOf } from "../tab-kinds/registry.ts";
import type { EntryNameDto, TabLocation } from "./tab-location.ts";

export type { SortKey, SortSpec, TabDefaults, ViewMode } from "../tab-kinds/folder/index.ts";
export {
  archiveHolder,
  type EntryNameDto,
  sameLocation,
  sameName,
  type TabLocation,
} from "./tab-location.ts";

export type PanelIndex = 0 | 1;

/** A tab: its kind (`tab-kinds/`, ADR-0038), what the kind knows about it, and whether it is locked. */
export interface TabState extends FolderData {
  readonly id: string;
  /** The id of its {@link TabKind}; only the registry reads it (`kindOf`). */
  readonly kind: string;
  /** A locked tab keeps its folder: navigation from it opens a new tab (commands decide that). */
  readonly locked: boolean;
}

export interface PanelState {
  readonly id: string;
  readonly tabs: readonly TabState[];
  readonly activeTabId: string;
}

export interface WorkspaceState {
  readonly panels: readonly [PanelState, PanelState];
  readonly activePanel: PanelIndex;
}

/**
 * A place between a panel's tabs: before the tab now at `index` of `panel` (the tabs as they are,
 * a tab being moved there included), its tab count for the end.
 */
export interface TabSlot {
  readonly panel: PanelIndex;
  readonly index: number;
}

/** A tab to create: its id and where it starts. */
export interface NewTab {
  readonly id: string;
  readonly location: TabLocation;
}

/**
 * The tab a panel gets when its last tab is closed or moved out (owner decision 2026-12-22): a
 * new tab on the user's home folder, or on the roots overview while none is set
 * (`lastTabReplacement`).
 */
export interface ReplacementTab {
  readonly id: string;
  readonly location: TabLocation;
  readonly defaults: TabDefaults;
}

/** How a selection changes: replace it, add or remove names, or toggle each name. */
export type SelectMode = "replace" | "add" | "remove" | "toggle";

export type WorkspaceAction =
  | { readonly type: "focusPanel"; readonly panel: PanelIndex }
  | {
      readonly type: "openTab";
      readonly panel: PanelIndex;
      readonly id: string;
      readonly location: TabLocation;
      readonly defaults: TabDefaults;
      readonly cursor?: EntryNameDto | null;
      /** Opens the tab behind the others: the active panel and its active tab stay as they are. */
      readonly background?: boolean;
    }
  /**
   * Closes an unlocked tab. A panel's last tab closes only with `replacement`, which then becomes
   * the panel's one tab; without it the last tab stays.
   */
  | { readonly type: "closeTab"; readonly tabId: string; readonly replacement?: ReplacementTab }
  /** Closes every other unlocked tab of the panel holding `tabId`, which becomes active. */
  | { readonly type: "closeOtherTabs"; readonly tabId: string }
  /** Opens a copy of `tabId` (folder, history, view options; not the lock) right after it. */
  | { readonly type: "duplicateTab"; readonly tabId: string; readonly id: string }
  /**
   * Moves tab `tabId` with its whole state to `slot` (`tab-move.ts`): reordered in its panel or
   * moved to the other one; it becomes its panel's active tab and its panel the active one.
   * `replacement` is the tab a panel left without tabs gets; without it its last tab stays.
   */
  | {
      readonly type: "moveTab";
      readonly tabId: string;
      readonly slot: TabSlot;
      readonly replacement?: ReplacementTab;
    }
  /**
   * Opens a copy of `tabId` at `slot` as `tab.copyToOther` does (folder, cursor and view options),
   * shown in its panel; the active panel stays.
   */
  | { readonly type: "copyTab"; readonly tabId: string; readonly id: string; readonly slot: TabSlot }
  /**
   * Replaces the unlocked tabs of both panels (opening a saved tab set, `tab-replace.ts`). Each
   * panel keeps its locked tabs and gets the tabs given after them (a folder a locked tab shows is
   * not opened twice), or one roots overview tab when it has none; the first tab given (else the
   * first locked one) becomes its active tab.
   */
  | {
      readonly type: "replaceTabs";
      readonly panels: readonly [readonly NewTab[], readonly NewTab[]];
      readonly emptyIds: readonly [string, string];
      readonly defaults: TabDefaults;
    }
  /** Puts back the tabs of both panels as they were (Undo after opening a tab set). */
  | {
      readonly type: "restoreTabs";
      readonly panels: readonly [PanelState, PanelState];
      readonly activePanel: PanelIndex;
    }
  | { readonly type: "activateTab"; readonly tabId: string }
  /**
   * Shows `location` in the active tab; `cursor` places the cursor (for example on the folder left).
   * `freshTrail` starts a new breadcrumb trail at `location` even when it is on the old one (a
   * typed path or a loaded address); staying in the same folder keeps the trail.
   */
  | {
      readonly type: "navigate";
      readonly location: TabLocation;
      readonly cursor?: EntryNameDto | null;
      readonly freshTrail?: boolean;
    }
  | { readonly type: "back" }
  | { readonly type: "forward" }
  /** Moves the cursor of the active tab, or of tab `tabId` (a row gone from a panel not active). */
  | { readonly type: "setCursor"; readonly name: EntryNameDto | null; readonly tabId?: string }
  /** Changes the selection of the active tab, or of tab `tabId` (a drag's source, wherever focus went). */
  | {
      readonly type: "select";
      readonly names: readonly EntryNameDto[];
      readonly mode: SelectMode;
      readonly tabId?: string;
    }
  /** Drops selected names that no longer exist (after a listing changed). */
  | { readonly type: "retainSelection"; readonly existing: readonly EntryNameDto[] }
  | { readonly type: "setSort"; readonly sort: SortSpec }
  | { readonly type: "setViewMode"; readonly viewMode: ViewMode }
  | { readonly type: "setShowHidden"; readonly showHidden: boolean }
  /**
   * The user's view defaults changed from `previous` to `next` (settings loaded at startup, or
   * saved): each tab view field still equal to its previous default takes the new one; a field the
   * user changed in that tab (Alt+H, a sort) stays as it is.
   */
  | { readonly type: "applyTabDefaults"; readonly previous: TabDefaults; readonly next: TabDefaults }
  | { readonly type: "setLocked"; readonly tabId: string; readonly locked: boolean }
  | { readonly type: "swapPanels" }
  /** Tabs inside these closed mounts move to the folder of the outermost archive (`mounts.closed`). */
  | { readonly type: "leaveMounts"; readonly roots: readonly VfsPathDto[] };

/**
 * The folder a tab belongs to (`null`: the roots overview): the one it shows, or for a tab of another
 * kind the one its kind answers (ADR-0038). Code outside the workspace model reads a tab's folder
 * only through this (m6-change-amplification B4, `tab-folder.test.ts`).
 */
export function folderOf(tab: TabState): TabLocation {
  return kindOf(tab).folder(tab);
}

/** The folders some tabs show, in their order; tabs showing the roots overview are left out. */
export function tabFolders(tabs: readonly TabState[]): VfsPathDto[] {
  return tabs.flatMap((tab) => {
    const folder = folderOf(tab);
    return folder === null ? [] : [folder];
  });
}

/** A new tab showing a folder, the kind every panel can start with. */
export function createTab(id: string, location: TabLocation, defaults: TabDefaults): TabState {
  return { id, kind: FOLDER_KIND.id, locked: false, ...newFolderData(location, defaults) };
}

export const DEFAULT_TAB_DEFAULTS: TabDefaults = {
  sort: { key: "name", dir: "asc" },
  viewMode: "details",
  showHidden: false,
};

export function createWorkspace(
  ids: { readonly panels: readonly [string, string]; readonly tabs: readonly [string, string] },
  defaults: TabDefaults = DEFAULT_TAB_DEFAULTS,
): WorkspaceState {
  return {
    panels: [
      { id: ids.panels[0], tabs: [createTab(ids.tabs[0], null, defaults)], activeTabId: ids.tabs[0] },
      { id: ids.panels[1], tabs: [createTab(ids.tabs[1], null, defaults)], activeTabId: ids.tabs[1] },
    ],
    activePanel: 0,
  };
}

export function activeTab(state: WorkspaceState, panel: PanelIndex = state.activePanel): TabState {
  const panelState = state.panels[panel];
  const tab = panelState.tabs.find((candidate) => candidate.id === panelState.activeTabId);
  if (tab === undefined) {
    throw new Error("Workspace invariant broken: the active tab is not in its panel");
  }
  return tab;
}

/** Every tab of both panels: the first panel's, then the second's. */
export function allTabs(state: WorkspaceState): readonly TabState[] {
  return [...state.panels[0].tabs, ...state.panels[1].tabs];
}

/** The tab with id `tabId` in either panel, or `undefined`. */
export function findTab(state: WorkspaceState, tabId: string): TabState | undefined {
  return allTabs(state).find((tab) => tab.id === tabId);
}

/**
 * Whether `panel` may take one more tab. A panel holds at most `MAX_TABS_PER_PANEL` tabs, the most
 * a saved tab set keeps per panel (decisions-log, M4-4): the reducer refuses one more, so the
 * restored workspace and a saved tab set always keep every tab.
 */
export function canOpenTab(state: WorkspaceState, panel: PanelIndex): boolean {
  return state.panels[panel].tabs.length < MAX_TABS_PER_PANEL;
}

/**
 * Whether the tab `tabId` may be closed: it is not locked. A panel's last tab may be closed too
 * (owner decision 2026-12-22): a replacement tab takes its place (`lastTabReplacement`).
 */
export function canCloseTab(state: WorkspaceState, tabId: string): boolean {
  const tab = findTab(state, tabId);
  return tab !== undefined && !tab.locked;
}

/** A panel's tabs after its last one left: the replacement alone, or `null` (refused). */
export function replacedPanel(
  state: WorkspaceState,
  panel: PanelState,
  replacement: ReplacementTab | undefined,
): PanelState | null {
  if (replacement === undefined || panelOf(state, replacement.id) !== undefined) return null;
  const tab = createTab(replacement.id, replacement.location, replacement.defaults);
  return { ...panel, tabs: [tab], activeTabId: tab.id };
}

/** The panel holding `tabId`, or `undefined`. */
export function panelOf(state: WorkspaceState, tabId: string): PanelIndex | undefined {
  if (state.panels[0].tabs.some((tab) => tab.id === tabId)) return 0;
  if (state.panels[1].tabs.some((tab) => tab.id === tabId)) return 1;
  return undefined;
}
