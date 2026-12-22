import type { CommandLook } from "./command-look.ts";

/**
 * A group a command is listed in: menus show a group of two or more listed commands as a submenu
 * (`groupEntries`), flat lists of every command prefix its title (`groupedTitle`). The core gives no
 * command a group; modules assign them (`CoreModule.pluginCommandGroups`).
 */
export interface CommandGroup {
  readonly id: string;
  /** The submenu's title and icon. */
  readonly look: CommandLook;
}
