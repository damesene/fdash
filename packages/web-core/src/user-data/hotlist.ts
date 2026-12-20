/**
 * The bookmark hotlist of a path row (Total Commander's "directory hotlist", owner decision
 * 2026-12-20): the star at the end of every path row opens it for that panel's active tab. It
 * lists the bookmarks (each opens in the tab), then adds or removes the tab's folder, then opens
 * the bookmarks dialog. What it lists is decided here; the app draws the items and runs them by id.
 */
import type { BookmarkDto, VfsPathDto } from "@fdash/contracts";
import { sameLocation, type TabLocation } from "../workspace/workspace-state.ts";
import { isBookmarked } from "./bookmarks.ts";

/** One item of the hotlist: a command to run, with the bookmark it opens for a bookmark item. */
export interface HotlistItem {
  /** Unique in the list (a menu item's id). */
  readonly id: string;
  readonly commandId: string;
  /** A bookmark item: the folder it opens (run with `targetBookmark`). */
  readonly bookmark?: VfsPathDto;
  /** A bookmark's own name; without one it is shown as its path (as in the bookmarks dialog). */
  readonly name?: string;
  /** i18next key of a command item's label. */
  readonly labelKey?: string;
  /** The bookmark is the tab's current folder. */
  readonly current?: boolean;
  /** A separator goes before this item (between the bookmarks and the commands). */
  readonly separatorBefore?: boolean;
}

/** Whether the star of a tab showing `location` is drawn filled: its folder is bookmarked. */
export function isStarred(bookmarks: readonly BookmarkDto[], location: TabLocation): boolean {
  return location !== null && isBookmarked(bookmarks, location);
}

/**
 * The hotlist of a tab showing `location`: the bookmarks in their order, "Add current folder" or
 * "Remove current folder" (whichever applies; adding is disabled by its command in the roots
 * overview, which is no folder), and "Manage bookmarks…".
 */
export function hotlistItems(
  bookmarks: readonly BookmarkDto[],
  location: TabLocation,
): readonly HotlistItem[] {
  const marks = bookmarks.map(
    (bookmark, index): HotlistItem => ({
      id: `bookmark:${index}`,
      commandId: "bookmark.open",
      bookmark: bookmark.path,
      ...(bookmark.label === undefined ? {} : { name: bookmark.label }),
      current: location !== null && sameLocation(bookmark.path, location),
    }),
  );
  const starred = isStarred(bookmarks, location);
  const separatorBefore = marks.length > 0;
  return [
    ...marks,
    starred
      ? {
          id: "bookmark.remove",
          commandId: "bookmark.remove",
          labelKey: "hotlist.remove",
          separatorBefore,
        }
      : {
          id: "bookmark.add",
          commandId: "bookmark.add",
          labelKey: "hotlist.add",
          separatorBefore,
        },
    { id: "bookmarks.show", commandId: "bookmarks.show", labelKey: "hotlist.manage" },
  ];
}
