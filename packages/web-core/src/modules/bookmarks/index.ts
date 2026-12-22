/**
 * Bookmarks (ADR-0031): a per-user list of folders (one document of the per-user data store,
 * contracts `modules/bookmarks`), the hotlist at the end of each path row (Ctrl+D), the tab menu's
 * "Bookmark this folder" and "Remove bookmark", and the bookmarks section of the places view where
 * they are moved and removed. The public API of the module; everything else in this folder is
 * internal.
 *
 * Removing the module: delete this folder, `apps/web/src/modules/bookmarks` and
 * `packages/contracts/src/modules/bookmarks`, the lines that name `bookmarks` in the
 * `modules/registry.ts` and `modules/index.ts` files of web-core and contracts and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-bookmarks.spec.ts` with the page
 * objects `e2e/pages/bookmarks-*.ts`. `pnpm check:module-removal bookmarks` proves the rest.
 */

export {
  BOOKMARK_ROW_ITEMS,
  type BookmarkControls,
  type BookmarkRowItem,
  bookmarkCommands,
} from "./bookmark-commands.ts";
export {
  bookmarkId,
  canMoveBookmark,
  findBookmark,
  isBookmarked,
  movedBookmark,
  withBookmark,
  withoutBookmark,
} from "./bookmark-list.ts";
export { BOOKMARKS_MODULE } from "./bookmarks-module.ts";
export { type HotlistItem, hotlistItems, hotlistTarget, isBookmarkedLocation } from "./hotlist.ts";
