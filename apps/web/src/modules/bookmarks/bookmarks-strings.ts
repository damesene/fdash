/** English strings of the bookmarks module, merged into the app's dictionary while it runs. */
export const BOOKMARKS_STRINGS = {
  bookmarks: {
    bookmarks: "Bookmarks",
    noBookmarks: "No bookmarks yet: add one with the bookmark icon at the end of a path row.",
    added: "Bookmark added.",
    removed: "Bookmark removed.",
    /** The buttons on a bookmark's row of the places view (`BOOKMARK_ROW_ITEMS`). */
    row: { moveUp: "Move {{name}} up", moveDown: "Move {{name}} down", remove: "Remove {{name}}" },
    failed: "The bookmarks could not be changed: {{message}}",
    picker: "Bookmarks",
  },
  hotlist: {
    title: "Bookmarks",
    bookmarked: "This folder is bookmarked",
    add: "Add current folder",
    remove: "Remove current folder",
    manage: "Manage bookmarks…",
  },
  commands: {
    bookmark: {
      add: "Bookmark this folder",
      remove: "Remove bookmark",
      open: "Open bookmark",
      moveUp: "Move bookmark up",
      moveDown: "Move bookmark down",
      removeItem: "Remove this bookmark",
    },
    bookmarks: { hotlist: "Bookmark hotlist" },
  },
} as const;
