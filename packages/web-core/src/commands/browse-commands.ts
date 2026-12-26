/**
 * Read-only commands of the desktop UI (M2): navigation, cursor, selection, tabs, panels, view
 * options and download (of one file; tap and Enter open a file in a viewer, `open-file.ts`). Keys, the function-key bar and menus all run them by id; what they do is
 * decided here and tested without React. Cursor, selection and tab strip commands live in their
 * own modules and are listed here in the same order as before.
 */
import { isFolder, type Row } from "../listing/listing-view.ts";
import { targetRows } from "../listing/target-rows.ts";
import { activeFolder, activeTab, folderOf, otherPanel } from "../workspace/workspace-state.ts";
import {
  type BrowseCommand,
  type BrowseContext,
  cursorRow,
  listsEntries,
  listsFolder,
  moveTo,
  rows,
} from "./browse-context.ts";
import { variant } from "./command-look.ts";
import { CURSOR_COMMANDS, SELECTION_COMMANDS } from "./cursor-commands.ts";
import { go, goParent, navigateIn } from "./navigation.ts";
import { openFile } from "./open-file.ts";
import { TAB_MOVE_COMMANDS } from "./tab-move-commands.ts";
import { openFolderTab } from "./tab-place.ts";
import { TAB_STRIP_COMMANDS } from "./tab-strip-commands.ts";

/**
 * The one file Download acts on: the only marked row, else the cursor's (the menu's scope). A
 * folder or several items are downloaded as one file by a module (ADR-0033), never here.
 */
function downloadable(context: BrowseContext): Row | undefined {
  const folder = activeFolder(context.workspace);
  if (folder === undefined) return undefined;
  const targets = targetRows(folder, rows(context), context.menuScope);
  const [row] = targets;
  return targets.length === 1 && row?.kind === "file" ? row : undefined;
}

const SORT_ICONS = { name: "sortName", ext: "sortExt", size: "sortSize", mtime: "sortDate" } as const;

export const BROWSE_COMMANDS: readonly BrowseCommand[] = [
  {
    id: "panel.focusOther",
    titleKey: "commands.panel.focusOther",
    icon: "focusOther",
    // The single layout shows one panel: Tab there moves the focus in the page's order instead
    // (m6-accessibility item 9, `PASS_WHEN_DISABLED`).
    isEnabled: (context) => (context.layout ?? "dual") === "dual",
    run: ({ workspace, dispatch }) =>
      dispatch({ type: "focusPanel", panel: otherPanel(workspace.activePanel) }),
  },
  {
    // Tab and Shift+Tab switch panels, so this is the way by keyboard to the tabs and the row under them.
    id: "panel.focusButtons",
    titleKey: "commands.panel.focusButtons",
    icon: "focusButtons",
    isEnabled: ({ layout, focusButtons }) => (layout ?? "dual") === "dual" && focusButtons !== undefined,
    run: ({ workspace, focusButtons }) => focusButtons?.(workspace.activePanel),
  },
  {
    id: "panel.swap",
    titleKey: "commands.panel.swap",
    icon: "swapPanels",
    run: ({ dispatch }) => dispatch({ type: "swapPanels" }),
  },
  {
    id: "entry.open",
    titleKey: "commands.entry.open",
    icon: "open",
    isEnabled: (context) => cursorRow(context) !== undefined,
    run: async (context) => {
      const row = cursorRow(context);
      if (row === undefined) return;
      // Links are opened as folders; a link to a file shows the error and the download action.
      if (row.kind === "parent") goParent(context);
      else if (isFolder(row) || row.kind === "symlink") go(context, row.path);
      else if (row.kind === "file") await openFile(context, row);
    },
  },
  {
    id: "entry.openInNewTab",
    titleKey: "commands.entry.openInNewTab",
    icon: "openInNewTab",
    // A middle click on a folder row, or the file menu: the folder opens behind the active tab.
    isEnabled: (context) => {
      const row = cursorRow(context);
      return row !== undefined && isFolder(row);
    },
    run: (context) => {
      const row = cursorRow(context);
      if (row === undefined || !isFolder(row)) return;
      openFolderTab(context, {
        panel: context.workspace.activePanel,
        id: context.newTabId(),
        location: row.path,
        defaults: context.tabDefaults,
        background: true,
      });
    },
  },
  {
    id: "entry.contextMenu",
    titleKey: "commands.entry.contextMenu",
    icon: "contextMenu",
    isEnabled: (context) => listsEntries(context) && context.openContextMenu !== undefined,
    run: (context) => {
      // The menu opens at the cursor's row, so that has to be in view.
      const row = cursorRow(context);
      if (row !== undefined) moveTo(context, row.name);
      context.openContextMenu?.();
    },
  },
  {
    id: "view.sortMenu",
    titleKey: "commands.view.sortMenu",
    icon: "sort",
    isEnabled: (context) => listsEntries(context) && context.openSortMenu !== undefined,
    run: (context) => context.openSortMenu?.(),
  },
  {
    id: "entry.download",
    titleKey: "commands.entry.download",
    icon: "download",
    isEnabled: (context) => downloadable(context) !== undefined,
    run: (context) => {
      const row = downloadable(context);
      if (row !== undefined) context.downloadFile(row.path);
    },
  },
  {
    id: "navigate.parent",
    titleKey: "commands.navigate.parent",
    icon: "parent",
    isEnabled: listsFolder,
    run: goParent,
  },
  {
    id: "navigate.back",
    titleKey: "commands.navigate.back",
    icon: "back",
    isEnabled: ({ workspace }) =>
      (activeFolder(workspace)?.history.back.length ?? 0) > 0 && !activeTab(workspace).locked,
    run: ({ dispatch }) => dispatch({ type: "back" }),
  },
  {
    id: "navigate.forward",
    titleKey: "commands.navigate.forward",
    icon: "forward",
    isEnabled: ({ workspace }) =>
      (activeFolder(workspace)?.history.forward.length ?? 0) > 0 && !activeTab(workspace).locked,
    run: ({ dispatch }) => dispatch({ type: "forward" }),
  },
  ...CURSOR_COMMANDS,
  ...SELECTION_COMMANDS,
  ...TAB_STRIP_COMMANDS,
  ...TAB_MOVE_COMMANDS,
  ...([0, 1] as const).map(
    (panel): BrowseCommand => ({
      id: panel === 0 ? "root.chooseLeft" : "root.chooseRight",
      titleKey: panel === 0 ? "commands.root.chooseLeft" : "commands.root.chooseRight",
      icon: "roots",
      // Shows the roots overview in that panel, cursor on the root shown now.
      run: (context) => {
        const location = folderOf(activeTab(context.workspace, panel));
        if (location === null) context.dispatch({ type: "focusPanel", panel });
        else navigateIn(context, panel, null, location.rootId);
      },
    }),
  ),
  {
    id: "path.edit",
    titleKey: "commands.path.edit",
    icon: "editPath",
    isEnabled: listsEntries,
    run: ({ workspace, editPath }) => editPath(workspace.activePanel),
  },
  {
    id: "view.refresh",
    titleKey: "commands.view.refresh",
    icon: "refresh",
    isEnabled: listsEntries,
    // An explicit reload (the key, the action bar, a menu, pull to refresh) says so when it is done.
    run: async ({ workspace, refresh, reloaded }) => {
      const panel = workspace.activePanel;
      const location = folderOf(activeTab(workspace, panel));
      if (await refresh(panel)) reloaded?.(location);
    },
  },
  {
    id: "view.toggleHidden",
    titleKey: "commands.view.toggleHidden",
    icon: "showHidden",
    isEnabled: listsEntries,
    // "Show hidden files" while they are hidden, "Hide hidden files" while they are shown.
    variants: [variant("showHidden", { titleKey: "commands.view.hideHidden", icon: "hideHidden" })],
    run: ({ workspace, dispatch }) => {
      const folder = activeFolder(workspace);
      if (folder !== undefined) dispatch({ type: "setShowHidden", showHidden: !folder.showHidden });
    },
  },
  ...(["name", "ext", "size", "mtime"] as const).map(
    (key): BrowseCommand => ({
      id: `view.sortBy.${key}`,
      titleKey: `commands.view.sortBy.${key}`,
      icon: SORT_ICONS[key],
      isEnabled: listsEntries,
      // Choosing the current key again reverses the direction.
      run: ({ workspace, dispatch }) => {
        const sort = activeFolder(workspace)?.sort;
        if (sort === undefined) return;
        const dir = sort.key === key ? (sort.dir === "asc" ? "desc" : "asc") : "asc";
        dispatch({ type: "setSort", sort: { key, dir } });
      },
    }),
  ),
];
