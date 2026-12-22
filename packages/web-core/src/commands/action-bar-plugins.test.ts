import { describe, expect, it } from "vitest";
import { DEFAULT_ACTION_BAR_ORDER, decodeActionBarOrder, encodeActionBarOrder } from "./action-bar-order.ts";
import {
  actionBarCandidates,
  addToActionBar,
  presentActionBarList,
  removeFromActionBar,
  reorderPresentActionBar,
} from "./action-bar-plugins.ts";

const UNPACK = "plugin.zip.extractHere";
const SHA = "plugin.checksum.sha256";
const OFFERED = [UNPACK, SHA];

describe("plugin commands on the action bar settings page", () => {
  it("offers the plugin commands a list does not hold yet, and only plugin commands", () => {
    expect(actionBarCandidates(DEFAULT_ACTION_BAR_ORDER, "browsing", [...OFFERED, "view.refresh"])).toEqual(
      OFFERED,
    );
    const added = addToActionBar(DEFAULT_ACTION_BAR_ORDER, "browsing", UNPACK);
    expect(actionBarCandidates(added, "browsing", OFFERED)).toEqual([SHA]);
    // Each mode has its own list.
    expect(actionBarCandidates(added, "selection", OFFERED)).toEqual(OFFERED);
  });

  it("adds a plugin command at the end of a list, once, and removes it again", () => {
    const added = addToActionBar(DEFAULT_ACTION_BAR_ORDER, "selection", SHA);
    expect(added.selection.at(-1)).toBe(SHA);
    expect(added.browsing).toBe(DEFAULT_ACTION_BAR_ORDER.browsing);
    expect(addToActionBar(added, "selection", SHA)).toBe(added);
    expect(removeFromActionBar(added, "selection", SHA)).toEqual(DEFAULT_ACTION_BAR_ORDER);
  });

  it("never adds or removes a built-in command", () => {
    expect(addToActionBar(DEFAULT_ACTION_BAR_ORDER, "browsing", "file.copyTo")).toBe(
      DEFAULT_ACTION_BAR_ORDER,
    );
    expect(removeFromActionBar(DEFAULT_ACTION_BAR_ORDER, "browsing", "view.refresh")).toBe(
      DEFAULT_ACTION_BAR_ORDER,
    );
  });

  it("stores an added plugin command with the list and decodes it back", () => {
    const added = addToActionBar(DEFAULT_ACTION_BAR_ORDER, "browsing", UNPACK);
    const stored = encodeActionBarOrder(added);
    expect(stored.browsing.at(-1)).toBe(UNPACK);
    expect(stored.selection).toEqual([]);
    expect(decodeActionBarOrder(stored)).toEqual(added);
  });

  it("hides the commands of a disabled or uninstalled plugin but keeps their place", () => {
    const list = ["folder.create", UNPACK, "view.refresh", SHA];
    const registered = (id: string) => id !== UNPACK;
    expect(presentActionBarList(list, registered)).toEqual(["folder.create", "view.refresh", SHA]);
    // Moving SHA-256 (shown third) to the top leaves the hidden Unpack where it was.
    const order = { browsing: list, selection: DEFAULT_ACTION_BAR_ORDER.selection };
    const moved = reorderPresentActionBar(order, "browsing", registered, 2, 0);
    expect(moved.browsing).toEqual([SHA, UNPACK, "folder.create", "view.refresh"]);
    // With the plugin back, Unpack shows at its place.
    expect(presentActionBarList(moved.browsing, () => true)).toEqual(moved.browsing);
  });
});
