import {
  BROWSE_COMMANDS,
  CLIPBOARD_COMMANDS,
  CommandRegistry,
  DISCARD_JOB_COMMAND,
  FILE_COMMANDS,
  JOB_COMMANDS,
  SHELL_COMMANDS,
  START_JOB_COMMAND,
  STATUS_COMMANDS,
  TAB_MENU_COMMANDS,
  VIEWER_COMMANDS,
} from "@fdash-app/web-core";
import type { AppContext } from "../../ui/app-shell-parts.ts";

/** The registry with the core's commands; modules and plugins register theirs while the shell runs. */
export function coreCommandRegistry(): CommandRegistry<AppContext> {
  const registry = new CommandRegistry<AppContext>();
  for (const command of [
    ...BROWSE_COMMANDS,
    ...FILE_COMMANDS,
    ...JOB_COMMANDS,
    ...CLIPBOARD_COMMANDS,
    START_JOB_COMMAND,
    DISCARD_JOB_COMMAND,
    ...TAB_MENU_COMMANDS,
    ...SHELL_COMMANDS,
    ...STATUS_COMMANDS,
    ...VIEWER_COMMANDS,
  ])
    registry.register(command);
  return registry;
}
