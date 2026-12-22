/**
 * The bookmark hotlist of a path row (Total Commander's "directory hotlist", owner decision
 * 2026-12-20): the bookmark button at the end of every path row opens it for that panel's active
 * tab. It lists the bookmarks (each opens in the tab), then adds or removes the tab's folder, then
 * opens the places view to manage them. What it lists is decided here; the app draws the items and
 * runs them by id.
 */
import type { BookmarkDto } from "@fdash-app/contracts";
import { sameLocation, type TabLocation } from "../../workspace/workspace-state.ts";
import { bookmarkId, isBookmarked } from "./bookmark-list.ts";

/** One item of the hotlist: a command to run, with the bookmark it opens for a bookmark item. */
export interface HotlistItem {
  /** Unique in the list (a menu item's id). */
  readonly id: string;
  readonly commandId: string;
  /** A bookmark item: the bookmark it opens (run with it as `targetItem`). */
  readonly bookmark?: BookmarkDto;
  /** i18next key of a command item's label. */
  readonly labelKey?: string;
  /** The bookmark is the tab's current folder. */
  readonly current?: boolean;
  /** A separator goes before this item (between the bookmarks and the commands). */
  readonly separatorBefore?: boolean;
}

/** Whether the bookmark button of a tab showing `location` is drawn filled: its folder is bookmarked. */
export function isBookmarkedLocation(bookmarks: readonly BookmarkDto[], location: TabLocation): boolean {
  return location !== null && isBookmarked(bookmarks, location);
}

/** The run target of a hotlist item: its bookmark, as `targetItem`. */
export function hotlistTarget(item: HotlistItem): { readonly targetItem?: string } {
  return item.bookmark === undefined ? {} : { targetItem: bookmarkId(item.bookmark.path) };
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
      bookmark,
      current: location !== null && sameLocation(bookmark.path, location),
    }),
  );
  const bookmarked = isBookmarkedLocation(bookmarks, location);
  const separatorBefore = marks.length > 0;
  return [
    ...marks,
    bookmarked
      ? { id: "bookmark.remove", commandId: "bookmark.remove", labelKey: "hotlist.remove", separatorBefore }
      : { id: "bookmark.add", commandId: "bookmark.add", labelKey: "hotlist.add", separatorBefore },
    { id: "places.show", commandId: "places.show", labelKey: "hotlist.manage" },
  ];
}
