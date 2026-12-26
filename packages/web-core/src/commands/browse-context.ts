import type { VfsPathDto } from "@fdash-app/contracts";
import type { InputMode, Layout } from "../layout/layout-policy.ts";
import { cursorRow as cursorRowOf, type Row } from "../listing/listing-view.ts";
import type { MenuScope } from "../listing/pointer-policy.ts";
import {
  activeFolder,
  activeTab,
  type EntryNameDto,
  listedFolder,
  type PanelIndex,
  type TabDefaults,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import type { Command } from "./command-registry.ts";
import type { TabMoveNote } from "./tab-place.ts";
import type { ViewerControls } from "./viewer-controls.ts";

/** What the read-only commands of the desktop UI work on, and the calls that leave the model. */
export interface BrowseContext {
  /**
   * The layout shown; `dual` when not given. In the single layout tab commands walk the one strip
   * holding both panels' tabs.
   */
  readonly layout?: Layout;
  /**
   * The primary pointer as `decideInput` decided it; unknown when not given (commands that depend
   * on it choose their conservative variant, the rename dialog).
   */
  readonly input?: InputMode;
  readonly workspace: WorkspaceState;
  readonly dispatch: (action: WorkspaceAction) => void;
  readonly newTabId: () => string;
  readonly tabDefaults: TabDefaults;
  /**
   * The user's home folder (settings): a panel whose last tab closes or moves out gets a new tab
   * on it; `null` or absent while none is set (the roots overview).
   */
  readonly homeFolder?: VfsPathDto | null;
  /** Rows of a panel's active tab in view order; `undefined` while loading or after an error. */
  readonly rowsOf: (panel: PanelIndex) => readonly Row[] | undefined;
  /** Rows visible at once in the active panel (PageUp and PageDown). */
  readonly pageSize: number;
  /**
   * Mounts a file a VFS provider opens on Enter (an archive) and shows its root (a failure is
   * reported where mounts report it); resolves to `false` when no provider opens the file, so
   * nothing happened (`openFile` then shows it in a viewer).
   */
  readonly mountFile: (path: VfsPathDto) => Promise<boolean>;
  /** The viewers of plugins (View, "Open with…", opening a file); absent before they are known. */
  readonly viewers?: ViewerControls;
  /** Downloads a file, an archive too: the Download command never mounts it. */
  readonly downloadFile: (path: VfsPathDto) => void;
  /**
   * Loads a panel's listing again; resolves to whether it loaded (a listing that fails shows its
   * error where it always does).
   */
  readonly refresh: (panel: PanelIndex) => Promise<boolean>;
  /**
   * Tells the user that a reload they asked for is done (owner decision 2026-12-21: an info in the
   * status line, "Reloaded /media/Movies"); `null`: the roots overview. Automatic reloads from
   * live events never call it.
   */
  readonly reloaded?: (location: VfsPathDto | null) => void;
  /** Tells the user where a tab went, or why it could not (the status line, read out by screen readers). */
  readonly noteTabMove: (note: TabMoveNote) => void;
  /** Moves a tab to a window of its own; absent where the environment opens no windows. */
  readonly detachTab?: (tabId: string) => void;
  /** Puts the focus on the first button of a panel, where the arrow keys walk through them all. */
  readonly focusButtons?: (panel: PanelIndex) => void;
  /** Turns a panel's path bar into a text field (the user types a path). */
  readonly editPath: (panel: PanelIndex) => void;
  /**
   * Shows the properties of the active tab's selection, or of the item under its cursor (always
   * the cursor item with the scope `cursor`).
   */
  readonly showInfo: (scope: MenuScope) => void;
  /**
   * What file commands act on: the selection, else the cursor row (`selection`, the default), or
   * the cursor row alone (`cursor`: a context menu opened on an unmarked row).
   */
  readonly menuScope?: MenuScope;
  /** The tab a tab command acts on (a middle click on a tab header); the active tab without it. */
  readonly targetTabId?: string;
  /**
   * An item of a feature module's own list a command acts on, by its id (a bookmark of the
   * hotlist): a generic target, so the shell knows no module's items (ADR-0031).
   */
  readonly targetItem?: string;
  /** Opens the file context menu at the cursor row (Shift+F10, the ContextMenu key). */
  readonly openContextMenu?: () => void;
  /** Opens the Sort menu (`view.sortMenu`, from More when Sort is not one of the bar's icons). */
  readonly openSortMenu?: () => void;
}

export type BrowseCommand = Command<BrowseContext>;

/** Rows of the active panel's tab in view order (none while loading). */
export function rows(context: BrowseContext): readonly Row[] {
  return context.rowsOf(context.workspace.activePanel) ?? [];
}

/** Whether the active tab lists entries (a folder or the roots overview): it has rows and a cursor. */
export function listsEntries({ workspace }: Pick<BrowseContext, "workspace">): boolean {
  return activeFolder(workspace) !== undefined;
}

/** Whether the active tab lists a folder, not the roots overview: there is something to select. */
export function listsFolder({ workspace }: Pick<BrowseContext, "workspace">): boolean {
  return listedFolder(activeTab(workspace)) !== null;
}

/** The row under the active tab's cursor. */
export function cursorRow(context: BrowseContext): Row | undefined {
  const folder = activeFolder(context.workspace);
  return folder === undefined ? undefined : cursorRowOf(rows(context), folder.cursor);
}

/** Puts the active tab's cursor on `name` and shows it, also when it was there already but scrolled out of view. */
export function moveTo(context: BrowseContext, name: EntryNameDto | null): void {
  context.dispatch({ type: "setCursor", name, shows: true });
}
