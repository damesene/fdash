import type { CoreModule } from "../core-module.ts";
import { bookmarkCommands } from "./bookmark-commands.ts";

/**
 * Bookmarks as a module (ADR-0031): Ctrl+D opens the hotlist; "Bookmark this folder" and "Remove
 * bookmark" follow "Set as home" in the tab menu, only the one that applies listed.
 */
export const BOOKMARKS_MODULE: CoreModule = {
  id: "bookmarks",
  keymap: { "bookmarks.hotlist": ["Ctrl+D"] },
  menus: [
    { menu: "tab", commandId: "bookmark.add", after: "tabSet.save", onlyWhenEnabled: true },
    { menu: "tab", commandId: "bookmark.remove", after: "bookmark.add", onlyWhenEnabled: true },
  ],
  commands: bookmarkCommands,
};
