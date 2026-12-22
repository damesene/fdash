import type { CommandGroup } from "./command-group.ts";
import { commandLook, type LookSource, lookTitle } from "./command-look.ts";

/**
 * A command's title in flat lists of every command (the keyboard shortcuts page, a palette):
 * "Group › Title" for a command listed in a group's submenu, else its title, as `commandTitle`
 * gives it.
 */
export function groupedTitle(
  translate: (key: string) => string,
  command: (LookSource & { readonly group?: CommandGroup }) | undefined,
  fallback: string,
): string {
  const title = lookTitle(translate, commandLook(command, fallback));
  const group = command?.group;
  return group === undefined ? title : `${lookTitle(translate, group.look)} › ${title}`;
}
