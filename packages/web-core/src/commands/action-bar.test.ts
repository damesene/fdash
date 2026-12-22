import { describe, expect, it } from "vitest";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { type ActionBarItem, actionBar } from "./action-bar.ts";
import { DEFAULT_ACTION_BAR_ORDER, reorderActionBar } from "./action-bar-order.ts";

const label = (item: ActionBarItem) => (item.kind === "command" ? item.commandId : `menu:${item.menu}`);
const more = (bar: readonly ActionBarItem[]) => {
  const last = bar.at(-1);
  return last?.kind === "menu" ? last.commandIds : [];
};

/** Ids without the entries feature modules add (each module tests its own place). */
const withoutModules = (ids: readonly string[]): string[] =>
  ids.filter((id) => !ENABLED_MODULES.actionBar.some((entry) => entry.commandId === id));

const input = (overrides: Partial<Parameters<typeof actionBar>[0]> = {}) => ({
  selectionMode: false,
  hasDraft: false,
  order: DEFAULT_ACTION_BAR_ORDER,
  slots: 7,
  isEnabled: () => true,
  ...overrides,
});

describe("action bar", () => {
  it("shows Paste with a draft, New folder, Select all, Sort, Refresh and More by default on a wide bar", () => {
    const bar = actionBar(input({ hasDraft: true }));
    expect(bar.map(label)).toEqual([...DEFAULT_ACTION_BAR_ORDER.browsing.slice(0, 6), "menu:more"]);
    expect(withoutModules(bar.map(label)).slice(0, 5)).toEqual([
      "clipboard.paste",
      "folder.create",
      "selection.all",
      "view.sortMenu",
      "view.refresh",
    ]);
    expect(bar[3]).toEqual({ kind: "command", commandId: "view.sortMenu", enabled: true, menu: "sort" });
    expect(more(bar)).toEqual(DEFAULT_ACTION_BAR_ORDER.browsing.slice(6));
    // Show hidden files is only in More by default (owner decision 2026-12-20, M4-31).
    expect(more(bar).at(-1)).toBe("view.toggleHidden");
  });

  it("leaves Paste out without a draft, so the next item takes its slot", () => {
    const bar = actionBar(input());
    expect(bar.map(label)).not.toContain("clipboard.paste");
    expect(more(bar)).not.toContain("clipboard.paste");
    expect(bar.map(label)[0]).toBe("folder.create");
    // The slot Paste leaves goes to the next item of the list.
    expect(bar.map(label).at(-2)).toBe(DEFAULT_ACTION_BAR_ORDER.browsing[6]);
  });

  it("shows Delete, Copy, Cut, Rename, Info and More in selection mode; More holds the rest", () => {
    const bar = actionBar(input({ selectionMode: true, slots: 6, hasDraft: true }));
    expect(bar.map(label)).toEqual([
      "entry.delete",
      "clipboard.copy",
      "clipboard.cut",
      "entry.rename",
      "selection.info",
      "menu:more",
    ]);
    expect(withoutModules(more(bar))).toEqual([
      "clipboard.paste",
      "entry.download",
      "folder.create",
      "file.upload",
      "entry.view",
      "entry.openWith",
    ]);
  });

  it("splits the list by the slots: a narrow bar moves the last icons into More, More stays", () => {
    const narrow = actionBar(input({ slots: 3 }));
    expect(narrow.map(label)).toEqual(["folder.create", "selection.all", "menu:more"]);
    expect(more(narrow)[0]).toBe("view.sortMenu");
    expect(actionBar(input({ slots: 1 })).map(label)).toEqual(["menu:more"]);
  });

  it("never lists an item of the bar in More, whatever the order and the slots", () => {
    for (let slots = 1; slots < 20; slots += 1) {
      for (const selectionMode of [false, true]) {
        const bar = actionBar(input({ slots, selectionMode, hasDraft: true }));
        const icons = bar.flatMap((item) => (item.kind === "command" ? [item.commandId] : []));
        expect(more(bar).filter((id) => icons.includes(id))).toEqual([]);
      }
    }
  });

  it("follows the user's order: Refresh moved to the end goes into More", () => {
    const refresh = DEFAULT_ACTION_BAR_ORDER.browsing.indexOf("view.refresh");
    const order = reorderActionBar(DEFAULT_ACTION_BAR_ORDER, "browsing", refresh, 99);
    const bar = actionBar(input({ order }));
    expect(bar.map(label)).not.toContain("view.refresh");
    expect(more(bar).at(-1)).toBe("view.refresh");
  });

  it("keeps items that cannot run in place, disabled; Download shows only where it applies", () => {
    const bar = actionBar(
      input({ selectionMode: true, slots: 6, isEnabled: (id) => id === "clipboard.copy" }),
    );
    expect(bar.slice(0, 3)).toEqual([
      { kind: "command", commandId: "entry.delete", enabled: false },
      { kind: "command", commandId: "clipboard.copy", enabled: true },
      { kind: "command", commandId: "clipboard.cut", enabled: false },
    ]);
    expect(more(bar)).toEqual(["folder.create", "file.upload", "entry.view", "entry.openWith"]);
    const oneFile = actionBar(
      input({ selectionMode: true, slots: 6, isEnabled: (id) => id === "entry.download" }),
    );
    expect(more(oneFile)[0]).toBe("entry.download");
  });
});
