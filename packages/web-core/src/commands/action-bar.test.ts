import { describe, expect, it } from "vitest";
import { type ActionBarItem, actionBar, SORT_COMMAND_IDS } from "./action-bar.ts";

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
  "selection.all",
  "selection.invert",
  "selection.info",
  "view.refresh",
  "view.toggleHidden",
];

const label = (item: ActionBarItem) => (item.kind === "command" ? item.commandId : `menu:${item.menu}`);

describe("action bar", () => {
  it("shows Delete, Copy, Cut, Rename, Info and More in selection mode; More holds the rest", () => {
    const bar = actionBar({
      selectionMode: true,
      selectionCount: 1,
      hasDraft: true,
      enabledCommandIds: ENABLED,
      isEnabled: (id: string) => (ENABLED as readonly string[]).includes(id),
    });
    expect(bar.map(label)).toEqual([
      "entry.delete",
      "clipboard.copy",
      "clipboard.cut",
      "entry.rename",
      "selection.info",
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
        "view.toggleHidden",
      ],
    });
  });

  it("keeps Rename on the bar but disabled for several items, and out of More", () => {
    const bar = actionBar({
      selectionMode: true,
      selectionCount: 3,
      hasDraft: false,
      enabledCommandIds: ENABLED,
      isEnabled: (id: string) => (ENABLED as readonly string[]).includes(id),
    });
    expect(bar.find((item) => label(item) === "entry.rename")).toEqual({
      kind: "command",
      commandId: "entry.rename",
      enabled: false,
    });
    const more = bar.at(-1);
    expect(more?.kind === "menu" ? more.commandIds : []).not.toContain("entry.rename");
  });

  it("shows View, New folder, Refresh, Sort, Select all, Paste with a draft and More outside selection mode", () => {
    const withDraft = actionBar({
      selectionMode: false,
      selectionCount: 0,
      hasDraft: true,
      enabledCommandIds: ENABLED,
      isEnabled: (id: string) => (ENABLED as readonly string[]).includes(id),
    });
    expect(withDraft.map(label)).toEqual([
      "view.toggleHidden",
      "folder.create",
      "view.refresh",
      "menu:sort",
      "selection.all",
      "clipboard.paste",
      "menu:more",
    ]);
    expect(withDraft[3]).toEqual({ kind: "menu", menu: "sort", commandIds: SORT_COMMAND_IDS });
    const more = withDraft.at(-1);
    expect(more?.kind === "menu" ? more.commandIds : []).toEqual([
      "clipboard.copy",
      "clipboard.cut",
      "entry.delete",
      "entry.rename",
      "file.copyTo",
      "file.moveTo",
      "plugin.archive.pack",
      "selection.invert",
      "selection.info",
    ]);
    const noDraft = actionBar({
      selectionMode: false,
      selectionCount: 0,
      hasDraft: false,
      enabledCommandIds: ENABLED,
      isEnabled: (id: string) => (ENABLED as readonly string[]).includes(id),
    });
    expect(noDraft.map(label)).not.toContain("clipboard.paste");
  });

  it("marks commands that cannot run now as disabled", () => {
    const bar = actionBar({
      selectionMode: true,
      selectionCount: 1,
      hasDraft: false,
      enabledCommandIds: ["clipboard.copy"],
      isEnabled: (id: string) => (["clipboard.copy"] as readonly string[]).includes(id),
    });
    expect(bar.slice(0, 3)).toEqual([
      { kind: "command", commandId: "entry.delete", enabled: false },
      { kind: "command", commandId: "clipboard.copy", enabled: true },
      { kind: "command", commandId: "clipboard.cut", enabled: false },
    ]);
  });
});
