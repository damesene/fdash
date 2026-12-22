import type { CoreModule } from "../core-module.ts";
import { bookmarkCommands } from "./bookmark-commands.ts";

/**
 * Bookmarks as a module (ADR-0031): Ctrl+D opens the hotlist; "Bookmark this folder" and "Remove
 * bookmark" end the tab menu (after "Set as home" and what modules registered later put there),
 * only the one that applies listed.
 */
export const BOOKMARKS_MODULE: CoreModule = {
  id: "bookmarks",
  keymap: { "bookmarks.hotlist": ["Ctrl+D"] },
  menus: [
    { menu: "tab", commandId: "bookmark.add", after: "tab.setHome", onlyWhenEnabled: true },
    { menu: "tab", commandId: "bookmark.remove", after: "bookmark.add", onlyWhenEnabled: true },
  ],
  commands: bookmarkCommands,
};
