/** Cursor and selection commands of the active panel (keys, the function-key bar and menus). */
import { moveCursor, nameKey, rangeNames } from "../listing/listing-view.ts";
import { selectionInfo } from "../listing/selection-info.ts";
import { activeFolder, activeTab, folderOf } from "../workspace/workspace-state.ts";
import { type BrowseCommand, type BrowseContext, cursorRow, moveTo, rows } from "./browse-context.ts";
import type { CommandIcon } from "./command-icons.ts";

function cursorMove(
  id: string,
  titleKey: string,
  icon: CommandIcon,
  move: (context: BrowseContext) => Parameters<typeof moveCursor>[2],
): BrowseCommand {
  return {
    id,
    titleKey,
    icon,
    run: (context) => {
      const folder = activeFolder(context.workspace);
      if (folder !== undefined) moveTo(context, moveCursor(rows(context), folder.cursor, move(context)));
    },
  };
}

function extend(id: string, titleKey: string, icon: CommandIcon, by: 1 | -1): BrowseCommand {
  return {
    id,
    titleKey,
    icon,
    // The roots overview has nothing to select.
    isEnabled: (context) => folderOf(activeTab(context.workspace)) !== null,
    run: (context) => {
      const view = rows(context);
      const from = cursorRow(context)?.name;
      if (from === undefined) return;
      const to = moveCursor(view, from, { by });
      if (to === null) return;
      context.dispatch({ type: "select", names: rangeNames(view, from, to), mode: "add" });
      moveTo(context, to);
    },
  };
}

export const CURSOR_COMMANDS: readonly BrowseCommand[] = [
  cursorMove("cursor.up", "commands.cursor.up", "cursorUp", () => ({ by: -1 })),
  cursorMove("cursor.down", "commands.cursor.down", "cursorDown", () => ({ by: 1 })),
  cursorMove("cursor.pageUp", "commands.cursor.pageUp", "pageUp", (context) => ({
    by: -Math.max(1, context.pageSize - 1),
  })),
  cursorMove("cursor.pageDown", "commands.cursor.pageDown", "pageDown", (context) => ({
    by: Math.max(1, context.pageSize - 1),
  })),
  cursorMove("cursor.first", "commands.cursor.first", "first", () => ({ to: "first" })),
  cursorMove("cursor.last", "commands.cursor.last", "last", () => ({ to: "last" })),
];

export const SELECTION_COMMANDS: readonly BrowseCommand[] = [
  {
    id: "selection.toggleAndDown",
    titleKey: "commands.selection.toggleAndDown",
    icon: "toggleSelect",
    // The roots overview has nothing to select.
    isEnabled: (context) =>
      folderOf(activeTab(context.workspace)) !== null && cursorRow(context) !== undefined,
    run: (context) => {
      const row = cursorRow(context);
      if (row === undefined) return;
      context.dispatch({ type: "select", names: [row.name], mode: "toggle" });
      moveTo(context, moveCursor(rows(context), row.name, { by: 1 }));
    },
  },
  extend("selection.extendUp", "commands.selection.extendUp", "extendUp", -1),
  extend("selection.extendDown", "commands.selection.extendDown", "extendDown", 1),
  {
    id: "selection.all",
    titleKey: "commands.selection.all",
    icon: "selectAll",
    isEnabled: ({ workspace }) => folderOf(activeTab(workspace)) !== null,
    run: (context) =>
      context.dispatch({ type: "select", names: rows(context).map((row) => row.name), mode: "replace" }),
  },
  {
    id: "selection.invert",
    titleKey: "commands.selection.invert",
    icon: "invert",
    isEnabled: ({ workspace }) => folderOf(activeTab(workspace)) !== null,
    run: (context) => {
      const selected = new Set(activeFolder(context.workspace)?.selection.map(nameKey));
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
    icon: "info",
    // The selection, or the item under the cursor; roots and the parent row have no properties.
    isEnabled: (context) => {
      const folder = activeFolder(context.workspace);
      if (folder === undefined || folder.location === null) return false;
      return selectionInfo(folder, rows(context), context.menuScope).kind !== "none";
    },
    run: ({ showInfo, menuScope }) => showInfo(menuScope ?? "selection"),
  },
  {
    id: "selection.clear",
    titleKey: "commands.selection.clear",
    icon: "clearSelection",
    run: ({ dispatch }) => dispatch({ type: "select", names: [], mode: "replace" }),
  },
];
