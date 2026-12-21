/**
 * Commands of the status line's message (owner decision 2026-12-21): a press on an error opens
 * the jobs list, where its details are, and dismisses it; with a mouse a small X dismisses it.
 */
import type { Command } from "../commands/command-registry.ts";
import type { StatusLineMessage } from "./status-messages.ts";

export interface StatusCommandContext {
  /** The message the status line shows now. */
  readonly statusMessage: StatusLineMessage | null;
  /** Opens the jobs list and dismisses the message. */
  readonly openStatusMessage: () => void;
  readonly dismissStatusMessage: () => void;
}

const dismissible = (context: StatusCommandContext) => context.statusMessage?.dismissible === true;

export const STATUS_COMMANDS: readonly Command<StatusCommandContext>[] = [
  {
    id: "status.openMessage",
    titleKey: "commands.status.openMessage",
    icon: "jobs",
    isEnabled: dismissible,
    run: (context) => context.openStatusMessage(),
  },
  {
    id: "status.dismissMessage",
    titleKey: "commands.status.dismissMessage",
    icon: "dismiss",
    isEnabled: dismissible,
    run: (context) => context.dismissStatusMessage(),
  },
];
