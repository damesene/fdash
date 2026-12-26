import {
  CommandRegistry,
  DETACHED_WINDOW_COMMANDS,
  type DetachedWindowContext,
  JOB_COMMANDS,
  type JobsContext,
  STATUS_COMMANDS,
  type StatusCommandContext,
} from "@fdash-app/web-core";

export type DetachedContext = DetachedWindowContext & JobsContext & StatusCommandContext;

/** All commands of a window with one tab: its own, and those of its jobs and messages. */
export function detachedCommandRegistry(): CommandRegistry<DetachedContext> {
  const registry = new CommandRegistry<DetachedContext>();
  for (const command of [...DETACHED_WINDOW_COMMANDS, ...JOB_COMMANDS, ...STATUS_COMMANDS])
    registry.register(command);
  return registry;
}
