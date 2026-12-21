import { commandLook, type LookSource, lookTitle } from "../../commands/command-look.ts";
import type { CommandCategory } from "./command-category.ts";

/**
 * A command's title in flat lists of every command (the keyboard shortcuts page, a palette):
 * "Category › Title" for a command listed in a category's submenu, else its title, as
 * `commandTitle` gives it.
 */
export function categorizedTitle(
  translate: (key: string) => string,
  command: (LookSource & { readonly category?: CommandCategory }) | undefined,
  fallback: string,
): string {
  const title = lookTitle(translate, commandLook(command, fallback));
  const category = command?.category;
  return category === undefined ? title : `${lookTitle(translate, category.look)} › ${title}`;
}
