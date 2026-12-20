import { describe, expect, it } from "vitest";
import { actionBarItems, type MenuState, MORE_MENU_COMMAND_IDS, menuCommandIds } from "./menus.ts";
import { PATH_MENU_COMMAND_IDS } from "./tab-commands.ts";

const state = (enabled: readonly string[], overrides: Partial<MenuState> = {}): MenuState => ({
  selectionMode: false,
  selectionCount: 0,
  hasDraft: false,
  isEnabled: (id) => enabled.includes(id),
  ...overrides,
});

describe("the More menu", () => {
  it("lists only enabled commands of the allow-list that are not on the bar", () => {
    const ids = menuCommandIds(
      "more",
      state(["file.copyTo", "cursor.down", "tab.goto.1", "folder.create", "jobs.toggle", "job.cancel"]),
    );
    // folder.create is on the bar; cursor moves, tab jumps and job commands are never listed.
    expect(ids).toEqual(["file.copyTo", "jobs.toggle"]);
  });

  it("keeps the allow-list's order and has no duplicates", () => {
    expect(new Set(MORE_MENU_COMMAND_IDS).size).toBe(MORE_MENU_COMMAND_IDS.length);
    const ids = menuCommandIds("more", state(["jobs.toggle", "selection.all", "file.moveTo"]));
    expect(ids).toEqual(["file.moveTo", "selection.all", "jobs.toggle"]);
  });

  it("moves the bar's selection commands out of More in selection mode", () => {
    const enabled = ["clipboard.copy", "clipboard.cut", "entry.delete", "entry.rename", "file.copyTo"];
    const items = actionBarItems(state(enabled, { selectionMode: true, selectionCount: 2 }));
    expect(items.map((item) => (item.kind === "command" ? item.commandId : `menu:${item.menu}`))).toEqual([
      "clipboard.copy",
      "clipboard.cut",
      "entry.delete",
      "menu:more",
    ]);
    // Rename is not on the bar for two items, so More offers it.
    expect(menuCommandIds("more", state(enabled, { selectionMode: true, selectionCount: 2 }))).toEqual([
      "file.copyTo",
      "entry.rename",
    ]);
  });
});

describe("the tab menu", () => {
  it("lists only the bookmark command that applies, and disabled commands too", () => {
    expect(menuCommandIds("tab", state(["bookmark.add"]))).toEqual([
      "tab.close",
      "tab.closeOthers",
      "tab.duplicate",
      "tab.toggleLock",
      "tab.setHome",
      "tabSet.save",
      "bookmark.add",
    ]);
    expect(menuCommandIds("tab", state(["bookmark.remove"]))).toContain("bookmark.remove");
    expect(menuCommandIds("tab", state(["bookmark.remove"]))).not.toContain("bookmark.add");
  });
});

describe("other menus", () => {
  it("lists the path menu and Sort and view as they are", () => {
    expect(menuCommandIds("path", state([]))).toEqual(PATH_MENU_COMMAND_IDS);
    expect(menuCommandIds("sortAndView", state([]))).toContain("view.refresh");
  });
});
