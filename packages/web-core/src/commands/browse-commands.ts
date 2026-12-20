/**
 * Read-only commands of the desktop UI (M2): navigation, cursor, selection, tabs, panels, view
 * options and download. Keys, the function-key bar and menus all run them by id; what they do is
 * decided here and tested without React.
 */
import type { VfsPathDto } from "@fdash/contracts";
import type { Layout } from "../layout/layout-policy.ts";
import {
  cursorRow as cursorRowOf,
  isFolder,
  moveCursor,
  nameKey,
  type Row,
  rangeNames,
} from "../listing/listing-view.ts";
import { stripNeighbour, stripTabIds } from "../workspace/single-layout.ts";
import {
  activeTab,
  type EntryNameDto,
  type PanelIndex,
  type TabDefaults,
  type TabLocation,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import type { Command } from "./command-registry.ts";

export interface BrowseContext {
  /**
   * The layout shown; `dual` when not given. In the single layout tab commands walk the one strip
   * holding both panels' tabs.
   */
  readonly layout?: Layout;
  readonly workspace: WorkspaceState;
  readonly dispatch: (action: WorkspaceAction) => void;
  readonly newTabId: () => string;
  readonly tabDefaults: TabDefaults;
  /** Rows of a panel's active tab in view order; `undefined` while loading or after an error. */
  readonly rowsOf: (panel: PanelIndex) => readonly Row[] | undefined;
  /** Rows visible at once in the active panel (PageUp and PageDown). */
  readonly pageSize: number;
  /** Delivers a file to the user (M2: download; viewers come with plugins). */
  readonly openFile: (path: VfsPathDto) => void;
  /** Loads a panel's listing again. */
  readonly refresh: (panel: PanelIndex) => void;
  /** Turns a panel's path bar into a text field (the user types a path). */
  readonly editPath: (panel: PanelIndex) => void;
  /** Shows the properties of the active tab's selection, or of the item under its cursor. */
  readonly showInfo: () => void;
}

type BrowseCommand = Command<BrowseContext>;

function rows(context: BrowseContext): readonly Row[] {
  return context.rowsOf(context.workspace.activePanel) ?? [];
}

function cursorRow(context: BrowseContext): Row | undefined {
  return cursorRowOf(rows(context), activeTab(context.workspace).cursor);
}

function moveTo(context: BrowseContext, name: EntryNameDto | null): void {
  context.dispatch({ type: "setCursor", name });
}

/**
 * Shows `location` in a panel's active tab, or in a new tab of that panel when the active one is
 * locked; the panel becomes the active one. Every navigation (keys, breadcrumbs, a typed path) goes
 * through here, so locks behave the same everywhere.
 */
export function navigateIn(
  context: Pick<BrowseContext, "workspace" | "dispatch" | "newTabId">,
  panel: PanelIndex,
  location: TabLocation,
  cursor: EntryNameDto | null = null,
): void {
  const tab = activeTab(context.workspace, panel);
  context.dispatch({ type: "focusPanel", panel });
  if (tab.locked) {
    context.dispatch({
      type: "openTab",
      panel,
      id: context.newTabId(),
      location,
      defaults: { sort: tab.sort, viewMode: tab.viewMode, showHidden: tab.showHidden },
      cursor,
    });
    return;
  }
  context.dispatch({ type: "navigate", location, cursor });
}

function go(context: BrowseContext, location: TabLocation, cursor: EntryNameDto | null = null): void {
  navigateIn(context, context.workspace.activePanel, location, cursor);
}

/** The parent of a location and the name to put the cursor on. `undefined` in the roots overview. */
export function parentOf(
  location: TabLocation,
): { location: TabLocation; cursor: EntryNameDto | null } | undefined {
  if (location === null) return undefined;
  const last = location.segments.at(-1);
  if (last !== undefined)
    return { location: { ...location, segments: location.segments.slice(0, -1) }, cursor: last };
  if (location.mount !== undefined) {
    // At a mount's root: the folder holding the archive, cursor on the archive (brief 11.2).
    const source = location.mount.source;
    const archive = source.segments.at(-1) ?? null;
    return { location: { ...source, segments: source.segments.slice(0, -1) }, cursor: archive };
  }
  return { location: null, cursor: location.rootId };
}

function cursorMove(
  id: string,
  titleKey: string,
  move: (context: BrowseContext) => Parameters<typeof moveCursor>[2],
): BrowseCommand {
  return {
    id,
    titleKey,
    run: (context) =>
      moveTo(context, moveCursor(rows(context), activeTab(context.workspace).cursor, move(context))),
  };
}

function extend(id: string, titleKey: string, by: 1 | -1): BrowseCommand {
  return {
    id,
    titleKey,
    // The roots overview has nothing to select.
    isEnabled: (context) => activeTab(context.workspace).location !== null,
    run: (context) => {
      const view = rows(context);
      const tab = activeTab(context.workspace);
      const from = cursorRowOf(view, tab.cursor)?.name;
      if (from === undefined) return;
      const to = moveCursor(view, from, { by });
      if (to === null) return;
      context.dispatch({ type: "select", names: rangeNames(view, from, to), mode: "add" });
      moveTo(context, to);
    },
  };
}

const otherPanel = (panel: PanelIndex): PanelIndex => (panel === 0 ? 1 : 0);

/** Tab ids the tab commands walk: the active panel's, or the whole strip in the single layout. */
function tabsInReach({ workspace, layout }: BrowseContext): readonly string[] {
  return layout === "single"
    ? stripTabIds(workspace)
    : workspace.panels[workspace.activePanel].tabs.map((tab) => tab.id);
}

export const BROWSE_COMMANDS: readonly BrowseCommand[] = [
  {
    id: "panel.focusOther",
    titleKey: "commands.panel.focusOther",
    run: ({ workspace, dispatch }) =>
      dispatch({ type: "focusPanel", panel: otherPanel(workspace.activePanel) }),
  },
  {
    id: "panel.swap",
    titleKey: "commands.panel.swap",
    run: ({ dispatch }) => dispatch({ type: "swapPanels" }),
  },
  {
    id: "entry.open",
    titleKey: "commands.entry.open",
    isEnabled: (context) => cursorRow(context) !== undefined,
    run: (context) => {
      const row = cursorRow(context);
      if (row === undefined) return;
      // Links are opened as folders; a link to a file shows the error and the download action.
      if (isFolder(row) || row.kind === "symlink") go(context, row.path);
      else if (row.kind === "file") context.openFile(row.path);
    },
  },
  {
    id: "entry.download",
    titleKey: "commands.entry.download",
    isEnabled: (context) => cursorRow(context)?.kind === "file",
    run: (context) => {
      const row = cursorRow(context);
      if (row?.kind === "file") context.openFile(row.path);
    },
  },
  {
    id: "navigate.parent",
    titleKey: "commands.navigate.parent",
    isEnabled: ({ workspace }) => activeTab(workspace).location !== null,
    run: (context) => {
      const parent = parentOf(activeTab(context.workspace).location);
      if (parent !== undefined) go(context, parent.location, parent.cursor);
    },
  },
  {
    id: "navigate.back",
    titleKey: "commands.navigate.back",
    isEnabled: ({ workspace }) =>
      activeTab(workspace).history.back.length > 0 && !activeTab(workspace).locked,
    run: ({ dispatch }) => dispatch({ type: "back" }),
  },
  {
    id: "navigate.forward",
    titleKey: "commands.navigate.forward",
    isEnabled: ({ workspace }) =>
      activeTab(workspace).history.forward.length > 0 && !activeTab(workspace).locked,
    run: ({ dispatch }) => dispatch({ type: "forward" }),
  },
  cursorMove("cursor.up", "commands.cursor.up", () => ({ by: -1 })),
  cursorMove("cursor.down", "commands.cursor.down", () => ({ by: 1 })),
  cursorMove("cursor.pageUp", "commands.cursor.pageUp", (context) => ({
    by: -Math.max(1, context.pageSize - 1),
  })),
  cursorMove("cursor.pageDown", "commands.cursor.pageDown", (context) => ({
    by: Math.max(1, context.pageSize - 1),
  })),
  cursorMove("cursor.first", "commands.cursor.first", () => ({ to: "first" })),
  cursorMove("cursor.last", "commands.cursor.last", () => ({ to: "last" })),
  {
    id: "selection.toggleAndDown",
    titleKey: "commands.selection.toggleAndDown",
    // The roots overview has nothing to select.
    isEnabled: (context) =>
      activeTab(context.workspace).location !== null && cursorRow(context) !== undefined,
    run: (context) => {
      const row = cursorRow(context);
      if (row === undefined) return;
      context.dispatch({ type: "select", names: [row.name], mode: "toggle" });
      moveTo(context, moveCursor(rows(context), row.name, { by: 1 }));
    },
  },
  extend("selection.extendUp", "commands.selection.extendUp", -1),
  extend("selection.extendDown", "commands.selection.extendDown", 1),
  {
    id: "selection.all",
    titleKey: "commands.selection.all",
    isEnabled: ({ workspace }) => activeTab(workspace).location !== null,
    run: (context) =>
      context.dispatch({ type: "select", names: rows(context).map((row) => row.name), mode: "replace" }),
  },
  {
    id: "selection.invert",
    titleKey: "commands.selection.invert",
    isEnabled: ({ workspace }) => activeTab(workspace).location !== null,
    run: (context) => {
      const selected = new Set(activeTab(context.workspace).selection.map(nameKey));
      context.dispatch({
        type: "select",
        names: rows(context)
          .filter((row) => !selected.has(nameKey(row.name)))
          .map((row) => row.name),
        mode: "replace",
      });
    },
  },
  {
    id: "selection.info",
    titleKey: "commands.selection.info",
    // The selection, or the item under the cursor; roots have no properties to show.
    isEnabled: (context) =>
      activeTab(context.workspace).location !== null && cursorRow(context) !== undefined,
    run: ({ showInfo }) => showInfo(),
  },
  {
    id: "selection.clear",
    titleKey: "commands.selection.clear",
    run: ({ dispatch }) => dispatch({ type: "select", names: [], mode: "replace" }),
  },
  {
    id: "tab.new",
    titleKey: "commands.tab.new",
    run: ({ workspace, dispatch, newTabId, tabDefaults }) => {
      const tab = activeTab(workspace);
      dispatch({
        type: "openTab",
        panel: workspace.activePanel,
        id: newTabId(),
        location: tab.location,
        defaults: tabDefaults,
      });
    },
  },
  {
    id: "tab.close",
    titleKey: "commands.tab.close",
    isEnabled: ({ workspace }) =>
      workspace.panels[workspace.activePanel].tabs.length > 1 && !activeTab(workspace).locked,
    run: ({ workspace, dispatch }) => dispatch({ type: "closeTab", tabId: activeTab(workspace).id }),
  },
  ...(["previous", "next"] as const).map(
    (direction): BrowseCommand => ({
      id: `tab.${direction}`,
      titleKey: `commands.tab.${direction}`,
      isEnabled: (context) => tabsInReach(context).length > 1,
      run: (context) => {
        const step = direction === "next" ? 1 : -1;
        if (context.layout === "single") {
          context.dispatch({ type: "activateTab", tabId: stripNeighbour(context.workspace, step) });
          return;
        }
        const { workspace } = context;
        const panel = workspace.panels[workspace.activePanel];
        const index = panel.tabs.findIndex((tab) => tab.id === panel.activeTabId);
        const target = panel.tabs[(index + step + panel.tabs.length) % panel.tabs.length];
        if (target !== undefined) context.dispatch({ type: "activateTab", tabId: target.id });
      },
    }),
  ),
  ...Array.from(
    { length: 9 },
    (_, index): BrowseCommand => ({
      id: `tab.goto${index + 1}`,
      titleKey: "commands.tab.goto",
      isEnabled: (context) => tabsInReach(context).length > index,
      run: (context) => {
        const target = tabsInReach(context)[index];
        if (target !== undefined) context.dispatch({ type: "activateTab", tabId: target });
      },
    }),
  ),
  {
    id: "tab.toggleLock",
    titleKey: "commands.tab.toggleLock",
    run: ({ workspace, dispatch }) => {
      const tab = activeTab(workspace);
      dispatch({ type: "setLocked", tabId: tab.id, locked: !tab.locked });
    },
  },
  ...([0, 1] as const).map(
    (panel): BrowseCommand => ({
      id: panel === 0 ? "root.chooseLeft" : "root.chooseRight",
      titleKey: panel === 0 ? "commands.root.chooseLeft" : "commands.root.chooseRight",
      // Shows the roots overview in that panel, cursor on the root shown now.
      run: (context) => {
        const location = activeTab(context.workspace, panel).location;
        if (location === null) context.dispatch({ type: "focusPanel", panel });
        else navigateIn(context, panel, null, location.rootId);
      },
    }),
  ),
  {
    id: "path.edit",
    titleKey: "commands.path.edit",
    run: ({ workspace, editPath }) => editPath(workspace.activePanel),
  },
  {
    id: "view.refresh",
    titleKey: "commands.view.refresh",
    run: ({ workspace, refresh }) => refresh(workspace.activePanel),
  },
  {
    id: "view.toggleHidden",
    titleKey: "commands.view.toggleHidden",
    run: ({ workspace, dispatch }) =>
      dispatch({ type: "setShowHidden", showHidden: !activeTab(workspace).showHidden }),
  },
  ...(["name", "ext", "size", "mtime"] as const).map(
    (key): BrowseCommand => ({
      id: `view.sortBy.${key}`,
      titleKey: `commands.view.sortBy.${key}`,
      // Choosing the current key again reverses the direction.
      run: ({ workspace, dispatch }) => {
        const { sort } = activeTab(workspace);
        const dir = sort.key === key ? (sort.dir === "asc" ? "desc" : "asc") : "asc";
        dispatch({ type: "setSort", sort: { key, dir } });
      },
    }),
  ),
];
