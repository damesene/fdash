/**
 * The workspace model (brief 11.2): two panels, each with tabs; each tab is of a kind that owns its
 * data (`tab-kinds/`): a folder with its history, cursor, selection, sort and view options. Pure data:
 * React renders it, commands change it through `workspaceReducer` (workspace.ts), and it is
 * serialisable for tab sets and for the single layout (M4). This module holds the shapes, constructors and queries.
 */
import { MAX_TABS_PER_PANEL, type VfsPathDto } from "@fdash-app/contracts";
import {
  type FolderAction,
  type FolderData,
  folderData,
  folderTab,
  type TabDefaults,
} from "../tab-kinds/folder/index.ts";
import type { KindTab } from "../tab-kinds/tab-kind.ts";
import { folderOf, isOpenedFromTab, openerOf } from "../tab-kinds/tab-questions.ts";
import type { EntryNameDto, TabLocation } from "./tab-location.ts";

export {
  type FolderData,
  folderData,
  listedFolder,
  type SelectMode,
  type SortKey,
  type SortSpec,
  type TabDefaults,
  type ViewMode,
} from "../tab-kinds/folder/index.ts";
export { folderOf } from "../tab-kinds/tab-questions.ts";
export {
  archiveHolder,
  type EntryNameDto,
  sameLocation,
  sameName,
  type TabLocation,
} from "./tab-location.ts";

export type PanelIndex = 0 | 1;

/** A tab: its kind (`tab-kinds/`, ADR-0038), what the kind knows about it, and whether it is locked. */
export interface TabState extends KindTab {
  readonly id: string;
  /** A locked tab keeps its folder: navigation from it opens a new tab (commands decide that). */
  readonly locked: boolean;
}

export interface PanelState {
  readonly id: string;
  readonly tabs: readonly TabState[];
  readonly activeTabId: string;
  /**
   * Its other tabs that were shown before the active one, the last shown first (`shown-before.ts`): what a
   * viewer or a page covered is shown again when it goes.
   */
  readonly shownBefore: readonly string[];
}

export interface WorkspaceState {
  readonly panels: readonly [PanelState, PanelState];
  readonly activePanel: PanelIndex;
  /** Tabs in windows of their own; this window keeps the truth about them (`tab-detach.ts`). */
  readonly detached: readonly DetachedTabState[];
}

/** A tab shown in a window of its own, with the place it had and goes back to. */
export interface DetachedTabState {
  readonly windowId: string;
  readonly tab: TabState;
  readonly slot: TabSlot;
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
  /** Opens a tab of any kind at `slot`, shown, its panel the active one. */
  | { readonly type: "addTab"; readonly id: string; readonly kind: KindTab; readonly slot: TabSlot }
  /** Gives a tab other data of its kind (a viewer's page shows another file). */
  | { readonly type: "setTabKind"; readonly tabId: string; readonly kind: KindTab }
  /**
   * Closes an unlocked tab. The tab it was opened from is shown when it is still there; its own panel
   * shows what {@link successorIn} answers. A panel's last tab closes only with `replacement`, which then becomes
   * the panel's one tab; without it the last tab stays.
   */
  | { readonly type: "closeTab"; readonly tabId: string; readonly replacement?: ReplacementTab }
  /** Closes every other unlocked tab of the panel holding `tabId`, which becomes active. */
  | { readonly type: "closeOtherTabs"; readonly tabId: string }
  /** Opens a copy of `tabId` (all its data; not the lock) right after it. */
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
  | { readonly type: "setLocked"; readonly tabId: string; readonly locked: boolean }
  | { readonly type: "swapPanels" }
  /** The window `windowId` shows the tab now: it leaves its panel as if closed, a locked one too. */
  | {
      readonly type: "detachTab";
      readonly tabId: string;
      readonly windowId: string;
      readonly replacement?: ReplacementTab;
    }
  /** What the window shows now. */
  | { readonly type: "setDetachedKind"; readonly windowId: string; readonly kind: KindTab }
  /** Puts the tab back into its panel, shown; refused while the panel is full. */
  | { readonly type: "attachTab"; readonly windowId: string }
  /** The user closed the window: its tab is closed too, a locked one goes back to its panel. */
  | { readonly type: "closeDetached"; readonly windowId: string }
  /** Every tab in a window of its own goes back to its panel, behind the others: this window goes. */
  | { readonly type: "attachAll" }
  /** What changes the folder a tab shows; other kinds of tabs ignore it. */
  | FolderAction;

/** The folders some tabs show, in their order; tabs showing the roots overview are left out. */
export function tabFolders(tabs: readonly TabState[]): VfsPathDto[] {
  return tabs.flatMap((tab) => {
    const folder = folderOf(tab);
    return folder === null ? [] : [folder];
  });
}

/** A new tab showing a folder, the kind every panel can start with. */
export function createTab(
  id: string,
  location: TabLocation,
  defaults: TabDefaults,
  cursor: EntryNameDto | null = null,
): TabState {
  return { id, ...folderTab(location, defaults, cursor), locked: false };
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
      startPanel(ids.panels[0], createTab(ids.tabs[0], null, defaults)),
      startPanel(ids.panels[1], createTab(ids.tabs[1], null, defaults)),
    ],
    activePanel: 0,
    detached: [],
  };
}

/** A panel with one tab. */
function startPanel(id: string, tab: TabState): PanelState {
  return { id, tabs: [tab], activeTabId: tab.id, shownBefore: [] };
}

export function activeTab(state: WorkspaceState, panel: PanelIndex = state.activePanel): TabState {
  const panelState = state.panels[panel];
  const tab = panelState.tabs.find((candidate) => candidate.id === panelState.activeTabId);
  if (tab === undefined) {
    throw new Error("Workspace invariant broken: the active tab is not in its panel");
  }
  return tab;
}

/** What the active tab of a panel knows of its folder; `undefined` when it is a tab of another kind. */
export function activeFolder(
  state: WorkspaceState,
  panel: PanelIndex = state.activePanel,
): FolderData | undefined {
  return folderData(activeTab(state, panel));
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
 * restored workspace and a saved tab set always keep every tab. A tab in a window of its own keeps its
 * place, so it can always come back.
 */
export function canOpenTab(state: WorkspaceState, panel: PanelIndex): boolean {
  return state.panels[panel].tabs.length + reservedPlaces(state, panel) < MAX_TABS_PER_PANEL;
}

/** Whether a tab that comes back from its window finds room in the panel. */
export function hasRoom(state: WorkspaceState, panel: PanelIndex): boolean {
  return state.panels[panel].tabs.length < MAX_TABS_PER_PANEL;
}

/** The places of a panel kept for tabs in windows of their own. */
export function reservedPlaces(state: WorkspaceState, panel: PanelIndex): number {
  return state.detached.filter((entry) => entry.slot.panel === panel).length;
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
  return startPanel(panel.id, tab);
}

/**
 * The tab `panel` shows once `gone`, one of its tabs, left it. For a tab opened from another one that is
 * the tab it was opened from, else the one it covered; else, as for a folder's tab, the one to its right,
 * else the last. `undefined`: it has no other tab.
 */
export function successorIn(panel: PanelState, gone: TabState): TabState | undefined {
  const rest = panel.tabs.filter((tab) => tab !== gone);
  const opener = openerOf(gone);
  const known = (id: string | undefined) => rest.find((tab) => tab.id === id);
  const covered = isOpenedFromTab(gone) ? panel.shownBefore.find((id) => id !== gone.id) : undefined;
  return (
    known(opener ?? undefined) ?? known(covered) ?? rest[Math.min(panel.tabs.indexOf(gone), rest.length - 1)]
  );
}

export const otherPanel = (panel: PanelIndex): PanelIndex => (panel === 0 ? 1 : 0);

/** The panel holding `tabId`, or `undefined`. */
export function panelOf(state: WorkspaceState, tabId: string): PanelIndex | undefined {
  if (state.panels[0].tabs.some((tab) => tab.id === tabId)) return 0;
  if (state.panels[1].tabs.some((tab) => tab.id === tabId)) return 1;
  return undefined;
}
