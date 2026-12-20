import { describe, expect, it } from "vitest";
import {
  actionBarItems,
  FILE_MENU_COMMAND_IDS,
  type MenuState,
  MORE_MENU_COMMAND_IDS,
  menuCommandIds,
  menuEntries,
} from "./menus.ts";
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
      state(["selection.info", "cursor.down", "tab.goto.1", "folder.create", "entry.download", "job.cancel"]),
    );
    // folder.create is on the bar; cursor moves, tab jumps and job commands are never listed.
    expect(ids).toEqual(["entry.download", "selection.info"]);
  });

  it("keeps the allow-list's order and has no duplicates", () => {
    expect(new Set(MORE_MENU_COMMAND_IDS).size).toBe(MORE_MENU_COMMAND_IDS.length);
    const ids = menuCommandIds("more", state(["selection.info", "file.upload", "entry.download"]));
    expect(ids).toEqual(["entry.download", "file.upload", "selection.info"]);
  });

  it("keeps the bar's own commands enabled although More never lists them", () => {
    const items = actionBarItems(state(["view.toggleHidden", "view.refresh", "folder.create"]));
    const enabled = items.flatMap((item) =>
      item.kind === "command" && item.enabled ? [item.commandId] : [],
    );
    expect(enabled).toEqual(["view.toggleHidden", "folder.create", "view.refresh"]);
  });

  it("lists only actions on the entries or the folder, never navigation, tabs, path, bookmarks or jobs", () => {
    const elsewhere = [
      "navigate.parent",
      "navigate.back",
      "navigate.forward",
      "view.refresh",
      "view.toggleHidden",
      "tab.new",
      "tab.close",
      "tab.duplicate",
      "tab.toggleLock",
      "tabSet.save",
      "bookmark.add",
      "bookmark.remove",
      "path.edit",
      "path.copy",
      "jobs.toggle",
      "selection.clear",
    ];
    expect(menuCommandIds("more", state([...elsewhere, "entry.download"]))).toEqual(["entry.download"]);
    expect(
      menuCommandIds(
        "more",
        state([...elsewhere, "entry.download"], { selectionMode: true, selectionCount: 1 }),
      ),
    ).toEqual(["entry.download"]);
  });

  it("moves the bar's selection commands out of More in selection mode", () => {
    const enabled = [
      "clipboard.copy",
      "clipboard.cut",
      "entry.delete",
      "entry.rename",
      "entry.download",
      "selection.all",
      "selection.invert",
    ];
    const items = actionBarItems(state(enabled, { selectionMode: true, selectionCount: 2 }));
    expect(items.map((item) => (item.kind === "command" ? item.commandId : `menu:${item.menu}`))).toEqual([
      "entry.delete",
      "clipboard.copy",
      "clipboard.cut",
      "entry.rename",
      "selection.info",
      "menu:more",
    ]);
    // The selection menu holds Select all and Invert; More holds what is left.
    expect(menuCommandIds("more", state(enabled, { selectionMode: true, selectionCount: 2 }))).toEqual([
      "entry.download",
    ]);
    expect(menuCommandIds("selection", state(enabled))).toEqual(["selection.all", "selection.invert"]);
  });
});

describe("Copy to and Move to", () => {
  it("are gone from every menu: Copy or Cut, then Paste where the items go (owner decision 2026-12-20)", () => {
    const all = (selectionMode: boolean) =>
      (["file", "tab", "path", "sort", "selection", "more"] as const).flatMap((menu) =>
        menuCommandIds(menu, state(["file.copyTo", "file.moveTo"], { selectionMode, selectionCount: 1 })),
      );
    for (const ids of [all(false), all(true), MORE_MENU_COMMAND_IDS, FILE_MENU_COMMAND_IDS]) {
      expect(ids).not.toContain("file.copyTo");
      expect(ids).not.toContain("file.moveTo");
    }
  });
});

describe("the tab menu", () => {
  it("lists only the bookmark command that applies, and disabled commands too", () => {
    expect(menuCommandIds("tab", state(["bookmark.add"]))).toEqual([
      "tab.close",
      "tab.closeOthers",
      "tab.closeAll",
      "tab.copyToOther",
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
  it("lists the path menu and Sort as they are", () => {
    expect(menuCommandIds("path", state([]))).toEqual(PATH_MENU_COMMAND_IDS);
    expect(menuCommandIds("sort", state([]))).toContain("view.sortBy.mtime");
  });
});

describe("the file context menu", () => {
  it("lists what can be done with the items and in the folder, disabled ones too", () => {
    expect(menuCommandIds("file", state([]))).toEqual(FILE_MENU_COMMAND_IDS);
    expect(FILE_MENU_COMMAND_IDS).toEqual(
      expect.arrayContaining([
        "entry.open",
        "entry.openInNewTab",
        "clipboard.copy",
        "entry.delete",
        "selection.info",
      ]),
    );
  });

  it("gives each item whether it can run and the first chord bound to it as the hint", () => {
    const chords: Readonly<Record<string, readonly string[]>> = {
      "entry.delete": ["F8", "Delete"],
      "clipboard.copy": ["Ctrl+C"],
    };
    const entries = menuEntries("file", state(["entry.delete"]), (id) => chords[id] ?? []);
    expect(entries.find((entry) => entry.commandId === "entry.delete")).toEqual({
      commandId: "entry.delete",
      enabled: true,
      shortcut: "F8",
    });
    expect(entries.find((entry) => entry.commandId === "clipboard.copy")).toEqual({
      commandId: "clipboard.copy",
      enabled: false,
      shortcut: "Ctrl+C",
    });
    expect(entries.find((entry) => entry.commandId === "entry.openInNewTab")?.shortcut).toBeNull();
  });
});
