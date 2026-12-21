import type { CommandLook } from "../../commands/command-look.ts";
import type { CommandCategory } from "./command-category.ts";

/** A menu item of a plugin command, with the category it is listed in, if any. */
export interface CategorizedItem {
  readonly look: CommandLook;
  readonly category?: CommandCategory | undefined;
}

/** An item shown as it is, or a category's submenu with its items. */
export type CategoryGrouped<Item> =
  | { readonly kind: "item"; readonly item: Item }
  | { readonly kind: "category"; readonly category: CommandCategory; readonly items: readonly Item[] };

/**
 * Groups the plugin items of a menu (owner decision 2026-12-21): a category with two or more items
 * becomes a submenu; a category with one item shows that item at the category's place, not a
 * one-item submenu. Submenus and items are sorted by title (an inline item of a category by the
 * category's title), and so are the items of a submenu. `titleOf` gives the shown title of a look.
 */
export function groupByCategory<Item extends CategorizedItem>(
  items: readonly Item[],
  titleOf: (look: CommandLook) => string,
): readonly CategoryGrouped<Item>[] {
  const byTitle = (a: { readonly title: string }, b: { readonly title: string }) =>
    a.title.localeCompare(b.title);
  const groups = new Map<string, { readonly category: CommandCategory; readonly items: Item[] }>();
  const loose: { readonly title: string; readonly grouped: CategoryGrouped<Item> }[] = [];
  for (const item of items) {
    if (item.category === undefined) {
      loose.push({ title: titleOf(item.look), grouped: { kind: "item", item } });
      continue;
    }
    const group = groups.get(item.category.id);
    if (group === undefined) groups.set(item.category.id, { category: item.category, items: [item] });
    else group.items.push(item);
  }
  const grouped = [...groups.values()].map(({ category, items: members }) => {
    const sorted = members
      .map((item) => ({ title: titleOf(item.look), item }))
      .sort(byTitle)
      .map(({ item }) => item);
    const [only] = sorted;
    return {
      title: titleOf(category.look),
      grouped:
        sorted.length === 1 && only !== undefined
          ? ({ kind: "item", item: only } as const)
          : ({ kind: "category", category, items: sorted } as const),
    };
  });
  return [...loose, ...grouped].sort(byTitle).map((entry) => entry.grouped);
}
