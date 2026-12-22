import { describe, expect, it } from "vitest";
import type { CommandGroup } from "./command-group.ts";
import type { CommandLook } from "./command-look.ts";
import { groupEntries } from "./group-entries.ts";
import { groupedTitle } from "./grouped-title.ts";

const look = (title: string): CommandLook => ({ titleKey: title, title, icon: "command", fromPlugin: true });
const tools: CommandGroup = { id: "tools", look: look("Tools") };
const item = (title: string, group?: CommandGroup) => ({
  look: look(title),
  ...(group === undefined ? {} : { group }),
});
const titleOf = (each: CommandLook) => each.title ?? each.titleKey;

/** The entries as text: items by title, groups as `{ Title: [items] }`. */
const shape = (entries: ReturnType<typeof groupEntries<ReturnType<typeof item>>>) =>
  entries.map((entry) =>
    entry.kind === "item"
      ? entry.item.look.title
      : { [titleOf(entry.group.look)]: entry.items.map((each) => each.look.title) },
  );

describe("command groups in menus", () => {
  it("sorts ungrouped items by title", () => {
    expect(shape(groupEntries([item("Zap"), item("Bake"), item("Mix")], titleOf))).toEqual([
      "Bake",
      "Mix",
      "Zap",
    ]);
  });

  it("lists a group of two or more as a sorted submenu at its title's place, one alone inline", () => {
    expect(shape(groupEntries([item("Zap"), item("Saw", tools), item("Drill", tools)], titleOf))).toEqual([
      { Tools: ["Drill", "Saw"] },
      "Zap",
    ]);
    // One item of a group sorts by the group's title, not its own.
    expect(shape(groupEntries([item("Saw", tools), item("Mix")], titleOf))).toEqual(["Mix", "Saw"]);
    expect(shape(groupEntries([item("Saw", tools), item("Use")], titleOf))).toEqual(["Saw", "Use"]);
  });
});

describe("flat lists of every command", () => {
  it("show 'Group › Title' for a command in a group, else the title", () => {
    const translate = (key: string) => key;
    expect(groupedTitle(translate, { titleKey: "saw", title: "Saw", group: tools }, "x")).toBe("Tools › Saw");
    expect(groupedTitle(translate, { titleKey: "zap", title: "Zap" }, "x")).toBe("Zap");
    expect(groupedTitle(translate, undefined, "gone")).toBe("gone");
  });
});
