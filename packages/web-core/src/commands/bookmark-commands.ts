/**
 * Commands on one bookmark of the bookmarks dialog (owner decision 2026-12-21): remove it, or move
 * it one place up or down in the list, whose order the hotlist shows too. Each acts on
 * `targetBookmark`, the bookmark whose row the button is on. Calls that leave the model go through
 * the context.
 */

import type { BookmarkDto, VfsPathDto } from "@fdash/contracts";
import { canMoveBookmark, isBookmarked } from "../user-data/bookmarks.ts";
import type { Command } from "./command-registry.ts";

export interface BookmarkContext {
  readonly bookmarks: readonly BookmarkDto[];
  /** The bookmark a command acts on (a row of the bookmarks dialog, an item of the hotlist). */
  readonly targetBookmark?: VfsPathDto;
  readonly removeBookmark: (path: VfsPathDto) => void;
  /** Moves the bookmark of `path` one place up (`-1`) or down (`1`) and saves the list. */
  readonly moveBookmark: (path: VfsPathDto, by: -1 | 1) => void;
}

type BookmarkCommand = Command<BookmarkContext>;

function move(id: string, titleKey: string, by: -1 | 1): BookmarkCommand {
  return {
    id,
    titleKey,
    icon: by < 0 ? "moveUp" : "moveDown",
    isEnabled: ({ bookmarks, targetBookmark }) =>
      targetBookmark !== undefined && canMoveBookmark(bookmarks, targetBookmark, by),
    run: (context) => {
      if (context.targetBookmark !== undefined) context.moveBookmark(context.targetBookmark, by);
    },
  };
}

export const BOOKMARK_COMMANDS: readonly BookmarkCommand[] = [
  move("bookmark.moveUp", "commands.bookmark.moveUp", -1),
  move("bookmark.moveDown", "commands.bookmark.moveDown", 1),
  {
    id: "bookmark.removeItem",
    titleKey: "commands.bookmark.removeItem",
    icon: "remove",
    isEnabled: ({ bookmarks, targetBookmark }) =>
      targetBookmark !== undefined && isBookmarked(bookmarks, targetBookmark),
    run: (context) => {
      if (context.targetBookmark !== undefined) context.removeBookmark(context.targetBookmark);
    },
  },
];

/** A button on a bookmark's row: its command and the i18next key of its name (`{{name}}`: the bookmark's). */
export interface BookmarkRowItem {
  readonly commandId: string;
  readonly labelKey: string;
}

/** The buttons on each bookmark's row in the bookmarks dialog, in order. */
export const BOOKMARK_ROW_ITEMS: readonly BookmarkRowItem[] = [
  { commandId: "bookmark.moveUp", labelKey: "bookmarks.row.moveUp" },
  { commandId: "bookmark.moveDown", labelKey: "bookmarks.row.moveDown" },
  { commandId: "bookmark.removeItem", labelKey: "bookmarks.row.remove" },
];
