/** Bookmarks, the hotlist, tab sets and the client of the per-user data store (ADR-0032). */
export { canMoveBookmark, isBookmarked, movedBookmark, withBookmark, withoutBookmark } from "./bookmarks.ts";
export { type HotlistItem, hotlistItems, isStarred } from "./hotlist.ts";
export { openTabSet, type TabSetContent, tabSetOf } from "./tab-sets.ts";
export {
  changeDocument,
  documentOf,
  itemsOf,
  readDocument,
  readItems,
  type StoredDocument,
  type StoredItem,
} from "./user-data-client.ts";
