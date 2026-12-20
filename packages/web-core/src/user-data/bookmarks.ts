/**
 * Bookmarks (M4 plan): a per-user list of folders, stored whole with a revision. Adding and
 * removing are pure changes of the list; the app saves the result based on the revision it read.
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
