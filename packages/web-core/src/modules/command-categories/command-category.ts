import { type PluginDto, resolveCommandCategories } from "@fdash-app/contracts";
import type { CommandGroup } from "../../commands/command-group.ts";
import type { CommandLook } from "../../commands/command-look.ts";
import { WELL_KNOWN_CATEGORY_LOOKS } from "./well-known.ts";

/** The icon of a category nobody gave one. */
const GENERIC_CATEGORY_ICON = "category";

/**
 * The categories of the given plugins' commands, by category id (contracts
 * `resolveCommandCategories`: a well-known category wins, then the first declaration by plugin
 * id, else a title made from the id), as command groups.
 */
export function pluginCategories(plugins: readonly PluginDto[]): ReadonlyMap<string, CommandGroup> {
  const resolved = resolveCommandCategories(
    plugins.map((plugin) => ({
      pluginId: plugin.id,
      declared: plugin.categories ?? [],
      used: plugin.commands.flatMap((command) => (command.category === undefined ? [] : [command.category])),
    })),
  );
  const categories = new Map<string, CommandGroup>();
  for (const [id, category] of resolved.byId) {
    const look: CommandLook =
      category.kind === "wellKnown"
        ? { ...WELL_KNOWN_CATEGORY_LOOKS[category.id], fromPlugin: false }
        : category.kind === "declared"
          ? {
              titleKey: id,
              title: category.declaration.title,
              icon: GENERIC_CATEGORY_ICON,
              ...(category.declaration.iconSvg === undefined
                ? {}
                : { iconSvg: category.declaration.iconSvg }),
              fromPlugin: true,
            }
          : { titleKey: id, title: category.title, icon: GENERIC_CATEGORY_ICON, fromPlugin: true };
    categories.set(id, { id, look });
  }
  return categories;
}

/**
 * The module's `pluginCommandGroups`: each plugin command that names a category is in that
 * category's group, by the command id its plugin declares.
 */
export function categoryGroups(plugins: readonly PluginDto[]): ReadonlyMap<string, CommandGroup> {
  const categories = pluginCategories(plugins);
  const groups = new Map<string, CommandGroup>();
  for (const plugin of plugins) {
    for (const command of plugin.commands) {
      const group = command.category === undefined ? undefined : categories.get(command.category);
      if (group !== undefined) groups.set(command.id, group);
    }
  }
  return groups;
}
