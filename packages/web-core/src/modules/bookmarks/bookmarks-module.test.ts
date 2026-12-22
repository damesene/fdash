import { describe, expect, it } from "vitest";
import { DEFAULT_ACTION_BAR_ORDER } from "../../commands/action-bar-order.ts";
import { type MenuState, menuCommandIds } from "../../commands/menus.ts";
import { SHELL_COMMANDS } from "../../commands/shell-commands.ts";
import { buildKeymap, DEFAULT_DESKTOP_KEYMAP } from "../../keymap/keymap.ts";
import { BOOKMARK_ROW_ITEMS, bookmarkCommands } from "./bookmark-commands.ts";
import { hotlistItems } from "./hotlist.ts";

const state = (enabled: readonly string[], overrides: Partial<MenuState> = {}): MenuState => ({
  selectionMode: false,
  selectionCount: 0,
  hasDraft: false,
  actionBar: { order: DEFAULT_ACTION_BAR_ORDER, slots: { browsing: 7, selection: 6 } },
  isEnabled: (id) => enabled.includes(id),
  lookOf: (id) => ({ titleKey: id, icon: "command", fromPlugin: false }),
  ...overrides,
});

describe("the bookmarks module's contributions", () => {
  it("lists only the bookmark command that applies, after Save tab set in the tab menu", () => {
    const add = menuCommandIds("tab", state(["bookmark.add"]));
    expect(add.slice(-2)).toEqual(["tabSet.save", "bookmark.add"]);
    expect(add).not.toContain("bookmark.remove");
    const remove = menuCommandIds("tab", state(["bookmark.remove"]));
    expect(remove.slice(-2)).toEqual(["tabSet.save", "bookmark.remove"]);
  });

  it("stays out of the More menu and opens the hotlist with Ctrl+D", () => {
    const elsewhere = ["bookmark.add", "bookmark.remove", "bookmarks.hotlist"];
    for (const selectionMode of [false, true]) {
      const ids = menuCommandIds("more", state(elsewhere, { selectionMode, selectionCount: 1 }));
      expect(ids.filter((id) => elsewhere.includes(id))).toEqual([]);
    }
    // Ctrl+D: Total Commander's directory hotlist.
    expect(buildKeymap(DEFAULT_DESKTOP_KEYMAP).commandFor("Ctrl+D")).toBe("bookmarks.hotlist");
  });

  it("gives every command of the hotlist and of a bookmark's row its own icon", () => {
    const commands = [...bookmarkCommands(undefined as never), ...SHELL_COMMANDS];
    const icon = (id: string) => commands.find((command) => command.id === id)?.icon;
    const ids = [
      ...BOOKMARK_ROW_ITEMS.map((item) => item.commandId),
      ...hotlistItems([], null).map((item) => item.commandId),
      ...hotlistItems([{ path: { rootId: "r", segments: [] } }], { rootId: "r", segments: [] }).map(
        (item) => item.commandId,
      ),
    ];
    expect(ids.filter((id) => icon(id) === undefined)).toEqual([]);
  });
});
