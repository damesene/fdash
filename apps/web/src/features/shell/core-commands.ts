import { CORE_COMMANDS, CommandRegistry } from "@fdash-app/web-core";
import type { AppContext } from "../../ui/app-shell-parts.ts";

/** The registry with the core's commands; modules and plugins register theirs while the shell runs. */
export function coreCommandRegistry(): CommandRegistry<AppContext> {
  const registry = new CommandRegistry<AppContext>();
  for (const command of CORE_COMMANDS) registry.register(command);
  return registry;
}
