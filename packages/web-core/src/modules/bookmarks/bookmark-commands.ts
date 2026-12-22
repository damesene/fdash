/**
 * The bookmarks module's commands (owner decisions 2026-12-20 and 2026-12-21): bookmark or
 * unbookmark the active tab's folder (tab menu, hotlist), open a bookmark (hotlist), move a bookmark
 * up or down or remove it (its row in the places view), and open the hotlist (Ctrl+D). A command on
 * one bookmark acts on `targetItem`, the bookmark's id (`bookmarkId`). What leaves the model goes
 * through the module's controls.
 */
import type { BookmarkDto, VfsPathDto } from "@fdash/contracts";
import type { BrowseCommand, BrowseContext } from "../../commands/browse-context.ts";
import { go } from "../../commands/navigation.ts";
import { activeTab } from "../../workspace/workspace-state.ts";
import { canMoveBookmark, findBookmark, isBookmarked } from "./bookmark-list.ts";

/** What the commands need from the app's half of the module. */
export interface BookmarkControls {
  /** The bookmarks as last read. */
  readonly bookmarks: () => readonly BookmarkDto[];
  readonly add: (path: VfsPathDto) => void;
  readonly remove: (path: VfsPathDto) => void;
  /** Moves the bookmark of `path` one place up (`-1`) or down (`1`) and saves the list. */
  readonly move: (path: VfsPathDto, by: -1 | 1) => void;
  /** Opens the active panel's hotlist at its bookmark button. */
  readonly openHotlist: () => void;
}

const folder = (context: BrowseContext): VfsPathDto | null => activeTab(context.workspace).location;

/** The module's commands, built for its controls (`commands` of `BOOKMARKS_MODULE`). */
export function bookmarkCommands(controls: BookmarkControls): readonly BrowseCommand[] {
  const target = (context: BrowseContext) => findBookmark(controls.bookmarks(), context.targetItem);
  const move = (id: string, titleKey: string, by: -1 | 1): BrowseCommand => ({
    id,
    titleKey,
    icon: by < 0 ? "moveUp" : "moveDown",
    isEnabled: (context) => {
      const bookmark = target(context);
      return bookmark !== undefined && canMoveBookmark(controls.bookmarks(), bookmark.path, by);
    },
    run: (context) => {
      const bookmark = target(context);
      if (bookmark !== undefined) controls.move(bookmark.path, by);
    },
  });
  return [
    {
      id: "bookmark.add",
      titleKey: "commands.bookmark.add",
      icon: "bookmarkAdd",
      isEnabled: (context) => {
        const path = folder(context);
        return path !== null && !isBookmarked(controls.bookmarks(), path);
      },
      run: (context) => {
        const path = folder(context);
        if (path !== null) controls.add(path);
      },
    },
    {
      id: "bookmark.remove",
      titleKey: "commands.bookmark.remove",
      icon: "bookmarkRemove",
      isEnabled: (context) => {
        const path = folder(context);
        return path !== null && isBookmarked(controls.bookmarks(), path);
      },
      run: (context) => {
        const path = folder(context);
        if (path !== null) controls.remove(path);
      },
    },
    {
      // A hotlist item: the bookmark opens in the active panel's tab (a new tab when it is locked).
      id: "bookmark.open",
      titleKey: "commands.bookmark.open",
      icon: "bookmark",
      isEnabled: (context) => target(context) !== undefined,
      run: (context) => {
        const bookmark = target(context);
        if (bookmark !== undefined) go(context, bookmark.path);
      },
    },
    move("bookmark.moveUp", "commands.bookmark.moveUp", -1),
    move("bookmark.moveDown", "commands.bookmark.moveDown", 1),
    {
      id: "bookmark.removeItem",
      titleKey: "commands.bookmark.removeItem",
      icon: "remove",
      isEnabled: (context) => target(context) !== undefined,
      run: (context) => {
        const bookmark = target(context);
        if (bookmark !== undefined) controls.remove(bookmark.path);
      },
    },
    {
      id: "bookmarks.hotlist",
      titleKey: "commands.bookmarks.hotlist",
      icon: "hotlist",
      run: () => controls.openHotlist(),
    },
  ];
}

/** A button on a bookmark's row: its command and the i18next key of its name (`{{name}}`: the bookmark's). */
export interface BookmarkRowItem {
  readonly commandId: string;
  readonly labelKey: string;
}

/** The buttons on each bookmark's row in the places view, in order. */
export const BOOKMARK_ROW_ITEMS: readonly BookmarkRowItem[] = [
  { commandId: "bookmark.moveUp", labelKey: "bookmarks.row.moveUp" },
  { commandId: "bookmark.moveDown", labelKey: "bookmarks.row.moveDown" },
  { commandId: "bookmark.removeItem", labelKey: "bookmarks.row.remove" },
];
