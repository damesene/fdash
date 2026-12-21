import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ENABLED_MODULES } from "../modules/registry.ts";
import {
  ACTION_BAR_MODES,
  DEFAULT_ACTION_BAR_ORDER,
  decodeActionBarList,
  decodeActionBarOrder,
  encodeActionBarOrder,
  estimateActionBarSlots,
  iconCount,
  moreStartsAt,
  moveActionBarItem,
  reorderActionBar,
  sameActionBarOrder,
  splitActionBar,
} from "./action-bar-order.ts";

const defaults = decodeActionBarOrder({ browsing: [], selection: [] });

/** The order without the entries feature modules add (each module tests its own place). */
const withoutModules = (ids: readonly string[]): string[] =>
  ids.filter((id) => !ENABLED_MODULES.actionBar.some((entry) => entry.commandId === id));

describe("the action bar order", () => {
  it("decodes empty lists as the default order: Paste, New folder, Select all, Sort, Refresh first, Show hidden files last (M4-31)", () => {
    expect(defaults).toEqual(DEFAULT_ACTION_BAR_ORDER);
    expect(withoutModules(defaults.browsing).slice(0, 5)).toEqual([
      "clipboard.paste",
      "folder.create",
      "selection.all",
      "view.sortMenu",
      "view.refresh",
    ]);
    expect(defaults.browsing.at(-1)).toBe("view.toggleHidden");
    expect(defaults.selection.slice(0, 5)).toEqual([
      "entry.delete",
      "clipboard.copy",
      "clipboard.cut",
      "entry.rename",
      "selection.info",
    ]);
  });

  it("never offers Copy to, Move to, navigation, tabs, jobs or the selection menu's commands in selection mode", () => {
    for (const mode of ACTION_BAR_MODES) {
      for (const id of ["file.copyTo", "file.moveTo", "navigate.back", "tab.new", "jobs.toggle"])
        expect(DEFAULT_ACTION_BAR_ORDER[mode]).not.toContain(id);
      expect(new Set(DEFAULT_ACTION_BAR_ORDER[mode]).size).toBe(DEFAULT_ACTION_BAR_ORDER[mode].length);
    }
    expect(DEFAULT_ACTION_BAR_ORDER.selection).not.toContain("selection.all");
    expect(DEFAULT_ACTION_BAR_ORDER.selection).not.toContain("selection.invert");
  });

  it("drops unknown and repeated ids, keeps plugin commands and appends commands missing from a stored list", () => {
    const decoded = decodeActionBarList("browsing", [
      "selection.info",
      "plugin.gone",
      "file.copyTo",
      "selection.info",
      "plugin.gone",
      "view.refresh",
    ]);
    // A plugin command keeps its place whether its plugin is there now or not (owner 2026-12-21).
    expect(decoded.slice(0, 3)).toEqual(["selection.info", "plugin.gone", "view.refresh"]);
    expect(decoded.slice(3)).toEqual(
      DEFAULT_ACTION_BAR_ORDER.browsing.filter((id) => id !== "selection.info" && id !== "view.refresh"),
    );
    // A command of the other mode only is unknown here.
    expect(decodeActionBarList("selection", ["view.refresh"])).toEqual(DEFAULT_ACTION_BAR_ORDER.selection);
  });

  it("always decodes to every built-in command of the mode exactly once, plugin commands at most once", async () => {
    const pluginId = fc.string().map((id) => `plugin.${id}`);
    for (const mode of ACTION_BAR_MODES) {
      await fc.assert(
        fc.property(
          fc.array(fc.oneof(fc.constantFrom(...DEFAULT_ACTION_BAR_ORDER[mode]), fc.string(), pluginId)),
          (ids) => {
            const decoded = decodeActionBarList(mode, ids);
            const builtIn = decoded.filter((id) => !id.startsWith("plugin."));
            expect([...builtIn].sort()).toEqual([...DEFAULT_ACTION_BAR_ORDER[mode]].sort());
            expect(new Set(decoded).size).toBe(decoded.length);
            const plugins = decoded.filter((id) => id.startsWith("plugin."));
            expect(plugins).toEqual([...new Set(ids.filter((id) => id.startsWith("plugin.")))]);
          },
        ),
      );
    }
  });

  it("stores a list in the default order empty, another one complete", () => {
    expect(encodeActionBarOrder(defaults)).toEqual({ browsing: [], selection: [] });
    const moved = reorderActionBar(
      defaults,
      "browsing",
      defaults.browsing.indexOf("view.refresh"),
      defaults.browsing.length - 1,
    );
    const stored = encodeActionBarOrder(moved);
    expect(stored.selection).toEqual([]);
    expect(stored.browsing.at(-1)).toBe("view.refresh");
    expect(decodeActionBarOrder(stored)).toEqual(moved);
  });

  it("moves an item to another place, clamped into the list", () => {
    expect(moveActionBarItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveActionBarItem(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveActionBarItem(["a", "b", "c"], 1, 9)).toEqual(["a", "c", "b"]);
    const list = ["a", "b"];
    expect(moveActionBarItem(list, 1, 1)).toBe(list);
    expect(moveActionBarItem([], 0, 1)).toEqual([]);
  });

  it("keeps every item once whatever is moved", async () => {
    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.string(), { minLength: 1 }),
        fc.integer(),
        fc.integer(),
        (list, from, to) => {
          expect([...moveActionBarItem(list, from, to)].sort()).toEqual([...list].sort());
        },
      ),
    );
  });
});

describe("the bar's slots", () => {
  it("shows the first items as icons, keeps one slot for More and lists the rest in More in order", () => {
    expect(splitActionBar(["a", "b", "c", "d"], 3)).toEqual({ bar: ["a", "b"], more: ["c", "d"] });
    expect(splitActionBar(["a", "b"], 9)).toEqual({ bar: ["a", "b"], more: [] });
    expect(splitActionBar(["a", "b"], 0)).toEqual({ bar: [], more: ["a", "b"] });
    expect(iconCount(7.9)).toBe(6);
  });

  it("never shows an item twice and never loses one", async () => {
    await fc.assert(
      fc.property(fc.uniqueArray(fc.string()), fc.integer({ min: -2, max: 30 }), (ids, slots) => {
        const { bar, more } = splitActionBar(ids, slots);
        expect([...bar, ...more]).toEqual(ids);
      }),
    );
  });

  it("marks where More starts in the whole list, skipping items that do not show now", () => {
    const ids = ["a", "paste", "b", "c", "d"];
    expect(moreStartsAt(ids, 3, () => false)).toBe(2);
    // Without a draft Paste takes no slot: More starts after a, b.
    expect(moreStartsAt(ids, 3, (id) => id === "paste")).toBe(3);
    expect(moreStartsAt(ids, 20, () => false)).toBe(5);
    expect(moreStartsAt(ids, 1, () => false)).toBe(0);
  });

  it("tells whether two orders are the same", () => {
    expect(sameActionBarOrder(defaults, DEFAULT_ACTION_BAR_ORDER)).toBe(true);
    expect(sameActionBarOrder(defaults, reorderActionBar(defaults, "selection", 0, 1))).toBe(false);
  });

  it("estimates the slots of a bar from its width", () => {
    expect(estimateActionBarSlots(412, 44, 16)).toBe(9);
    expect(estimateActionBarSlots(100, 44, 120)).toBe(1);
    expect(estimateActionBarSlots(100, 0, 0)).toBe(1);
  });
});
