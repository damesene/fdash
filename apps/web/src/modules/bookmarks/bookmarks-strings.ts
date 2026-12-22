/** English strings of the bookmarks module, merged into the app's dictionary while it runs. */
export const BOOKMARKS_STRINGS = {
  bookmarks: {
    bookmarks: "Bookmarks",
    noBookmarks: "No bookmarks yet: add one with the bookmark icon at the end of a path row.",
    added: "Bookmark added.",
    removed: "Bookmark removed.",
    /** The buttons on a bookmark's row of the places view (`BOOKMARK_ROW_ITEMS`). */
    row: { remove: "Remove {{name}}" },
    /** Reordering by dragging a row's handle (owner decision 2026-12-22), and what a screen reader hears. */
    sort: {
      handle: "Move {{name}}",
      instructions:
        "To move a bookmark, press Space or Enter, use the arrow keys, then press Space or Enter again to drop it, or Escape to cancel.",
      pickedUp: "Picked up {{name}}, position {{position}} of {{count}}.",
      movedTo: "{{name}} moved to position {{position}} of {{count}}.",
      dropped: "{{name}} dropped at position {{position}} of {{count}}.",
      cancelled: "Moving {{name}} cancelled, back at position {{position}} of {{count}}.",
    },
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
      removeItem: "Remove this bookmark",
    },
    bookmarks: { hotlist: "Bookmark hotlist" },
  },
} as const;
