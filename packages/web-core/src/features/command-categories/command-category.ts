import { type PluginDto, resolveCommandCategories } from "@fdash/contracts";
import type { CommandLook } from "../../commands/command-look.ts";
import { COMMAND_CATEGORIES_FEATURE, type CommandCategoriesFeature } from "./feature.ts";
import { WELL_KNOWN_CATEGORY_LOOKS } from "./well-known.ts";

/** The category a command is listed in: its id and how its submenu looks (title and icon). */
export interface CommandCategory {
  readonly id: string;
  readonly look: CommandLook;
}

/** The icon of a category nobody gave one. */
const GENERIC_CATEGORY_ICON = "category";

/**
 * The categories of the given plugins' commands, by category id (contracts
 * `resolveCommandCategories`: a well-known category wins, then the first declaration by plugin
 * id, else a title made from the id). Empty while the feature is off.
 */
export function pluginCategories(
  plugins: readonly PluginDto[],
  feature: CommandCategoriesFeature = COMMAND_CATEGORIES_FEATURE,
): ReadonlyMap<string, CommandCategory> {
  if (!feature.enabled) return new Map();
  const resolved = resolveCommandCategories(
    plugins.map((plugin) => ({
      pluginId: plugin.id,
      declared: plugin.categories ?? [],
      used: plugin.commands.flatMap((command) => (command.category === undefined ? [] : [command.category])),
    })),
  );
  const categories = new Map<string, CommandCategory>();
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
