/**
 * Bookmarks (M4 plan): a per-user list of folders, stored whole with a revision; the list's order
 * is the order the hotlist and the bookmarks dialog show. Adding, removing and moving are pure
 * changes of the list; the app saves the result based on the revision it read.
 */
import type { BookmarkDto, VfsPathDto } from "@fdash/contracts";
import { sameLocation } from "../workspace/workspace-state.ts";

export function isBookmarked(bookmarks: readonly BookmarkDto[], path: VfsPathDto): boolean {
  return bookmarks.some((bookmark) => sameLocation(bookmark.path, path));
}

/** The list with `path` appended; the same list when it is there already. */
export function withBookmark(bookmarks: readonly BookmarkDto[], path: VfsPathDto): readonly BookmarkDto[] {
  return isBookmarked(bookmarks, path) ? bookmarks : [...bookmarks, { path }];
}

/** The list without `path`. */
export function withoutBookmark(bookmarks: readonly BookmarkDto[], path: VfsPathDto): readonly BookmarkDto[] {
  return bookmarks.filter((bookmark) => !sameLocation(bookmark.path, path));
}

/**
 * The list with the bookmark of `path` moved one place up (`-1`) or down (`1`); the same list when
 * it is not there or already first or last.
 */
export function movedBookmark(
  bookmarks: readonly BookmarkDto[],
  path: VfsPathDto,
  by: -1 | 1,
): readonly BookmarkDto[] {
  const from = bookmarks.findIndex((bookmark) => sameLocation(bookmark.path, path));
  const to = from + by;
  const moving = bookmarks[from];
  if (from === -1 || moving === undefined || to < 0 || to >= bookmarks.length) return bookmarks;
  const rest = bookmarks.filter((_, index) => index !== from);
  return [...rest.slice(0, to), moving, ...rest.slice(to)];
}

/** Whether the bookmark of `path` can move one place up (`-1`) or down (`1`). */
export function canMoveBookmark(bookmarks: readonly BookmarkDto[], path: VfsPathDto, by: -1 | 1): boolean {
  return movedBookmark(bookmarks, path, by) !== bookmarks;
}
