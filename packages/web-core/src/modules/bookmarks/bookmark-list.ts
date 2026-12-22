/**
 * Bookmarks (M4 plan): a per-user list of folders, one document of the per-user data store
 * (ADR-0032); the list's order is the order the hotlist and the places view show. Adding, removing
 * and moving are pure changes of the list; the app saves the result based on the revision it read.
 */
import { type BookmarkDto, formatPathText, type VfsPathDto } from "@fdash-app/contracts";
import { sameLocation } from "../../workspace/workspace-state.ts";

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
 * The list with the bookmark of `path` moved so it ends up at `to` (an index of the list after the
 * move, clamped to the list); the same list when it is not there or already at `to`.
 */
export function bookmarkMovedTo(
  bookmarks: readonly BookmarkDto[],
  path: VfsPathDto,
  to: number,
): readonly BookmarkDto[] {
  const from = bookmarks.findIndex((bookmark) => sameLocation(bookmark.path, path));
  const moving = bookmarks[from];
  const at = Math.max(0, Math.min(to, bookmarks.length - 1));
  if (from === -1 || moving === undefined || at === from) return bookmarks;
  const rest = bookmarks.filter((_, index) => index !== from);
  return [...rest.slice(0, at), moving, ...rest.slice(at)];
}

/** The id a bookmark goes by in commands (`targetItem`) and lists: its path's text form. */
export function bookmarkId(path: VfsPathDto): string {
  return formatPathText(path);
}

/** The bookmark with the id `id` ({@link bookmarkId}), if the list has it. */
export function findBookmark(
  bookmarks: readonly BookmarkDto[],
  id: string | undefined,
): BookmarkDto | undefined {
  return id === undefined ? undefined : bookmarks.find((bookmark) => bookmarkId(bookmark.path) === id);
}
