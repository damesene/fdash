import type { CommandGroup } from "./command-group.ts";
import type { CommandLook } from "./command-look.ts";

/** A menu item of a plugin command, with the group it is listed in, if any. */
export interface GroupableItem {
  readonly look: CommandLook;
  readonly group?: CommandGroup | undefined;
}

/** An item shown as it is, or a group's submenu with its items. */
export type GroupedEntry<Item> =
  | { readonly kind: "item"; readonly item: Item }
  | { readonly kind: "group"; readonly group: CommandGroup; readonly items: readonly Item[] };

/**
 * Groups the plugin items of a menu (owner decision 2026-12-21): a group with two or more items
 * becomes a submenu; a group with one item shows that item at the group's place, not a one-item
 * submenu. Submenus and items are sorted by title (an inline item of a group by the group's
 * title), and so are the items of a submenu. `titleOf` gives the shown title of a look. Without
 * groups the items are only sorted.
 */
export function groupEntries<Item extends GroupableItem>(
  items: readonly Item[],
  titleOf: (look: CommandLook) => string,
): readonly GroupedEntry<Item>[] {
  const byTitle = (a: { readonly title: string }, b: { readonly title: string }) =>
    a.title.localeCompare(b.title);
  const groups = new Map<string, { readonly group: CommandGroup; readonly items: Item[] }>();
  const loose: { readonly title: string; readonly grouped: GroupedEntry<Item> }[] = [];
  for (const item of items) {
    if (item.group === undefined) {
      loose.push({ title: titleOf(item.look), grouped: { kind: "item", item } });
      continue;
    }
    const found = groups.get(item.group.id);
    if (found === undefined) groups.set(item.group.id, { group: item.group, items: [item] });
    else found.items.push(item);
  }
  const grouped = [...groups.values()].map(({ group, items: members }) => {
    const sorted = members
      .map((item) => ({ title: titleOf(item.look), item }))
      .sort(byTitle)
      .map(({ item }) => item);
    const [only] = sorted;
    return {
      title: titleOf(group.look),
      grouped:
        sorted.length === 1 && only !== undefined
          ? ({ kind: "item", item: only } as const)
          : ({ kind: "group", group, items: sorted } as const),
    };
  });
  return [...loose, ...grouped].sort(byTitle).map((entry) => entry.grouped);
}
