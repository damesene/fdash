import { describe, expect, it } from "vitest";
import { type ActionBarItem, actionBar, SORT_AND_VIEW_COMMAND_IDS } from "./action-bar.ts";

const ENABLED = [
  "clipboard.copy",
  "clipboard.cut",
  "clipboard.paste",
  "entry.delete",
  "entry.rename",
  "file.copyTo",
  "file.moveTo",
  "folder.create",
  "plugin.archive.pack",
  "view.refresh",
  "view.sortBy.name",
];

const label = (item: ActionBarItem) => (item.kind === "command" ? item.commandId : `menu:${item.menu}`);

describe("action bar", () => {
  it("shows Copy, Cut, Delete, Rename and More in selection mode", () => {
    const bar = actionBar({
      selectionMode: true,
      selectionCount: 1,
      hasDraft: true,
      enabledCommandIds: ENABLED,
    });
    expect(bar.map(label)).toEqual([
      "clipboard.copy",
      "clipboard.cut",
      "entry.delete",
      "entry.rename",
      "menu:more",
    ]);
    expect(bar.at(-1)).toEqual({
      kind: "menu",
      menu: "more",
      commandIds: [
        "clipboard.paste",
        "file.copyTo",
        "file.moveTo",
        "folder.create",
        "plugin.archive.pack",
        "view.refresh",
        "view.sortBy.name",
      ],
    });
  });

  it("offers Rename only for a single item", () => {
    const bar = actionBar({
      selectionMode: true,
      selectionCount: 3,
      hasDraft: false,
      enabledCommandIds: ENABLED,
    });
    expect(bar.map(label)).toEqual(["clipboard.copy", "clipboard.cut", "entry.delete", "menu:more"]);
  });

  it("shows New folder, Paste with a draft, Sort and view and More outside selection mode", () => {
    const withDraft = actionBar({
      selectionMode: false,
      selectionCount: 0,
      hasDraft: true,
      enabledCommandIds: ENABLED,
    });
    expect(withDraft.map(label)).toEqual([
      "folder.create",
      "clipboard.paste",
      "menu:sortAndView",
      "menu:more",
    ]);
    expect(withDraft[2]).toEqual({
      kind: "menu",
      menu: "sortAndView",
      commandIds: SORT_AND_VIEW_COMMAND_IDS,
    });
    const more = withDraft.at(-1);
    expect(more?.kind === "menu" ? more.commandIds : []).not.toContain("view.refresh");
    const noDraft = actionBar({
      selectionMode: false,
      selectionCount: 0,
      hasDraft: false,
      enabledCommandIds: ENABLED,
    });
    expect(noDraft.map(label)).toEqual(["folder.create", "menu:sortAndView", "menu:more"]);
  });

  it("marks commands that cannot run now as disabled", () => {
    const bar = actionBar({
      selectionMode: true,
      selectionCount: 1,
      hasDraft: false,
      enabledCommandIds: ["clipboard.copy"],
    });
    expect(bar.slice(0, 3)).toEqual([
      { kind: "command", commandId: "clipboard.copy", enabled: true },
      { kind: "command", commandId: "clipboard.cut", enabled: false },
      { kind: "command", commandId: "entry.delete", enabled: false },
    ]);
  });
});
