import { type ChoiceAction, Glyph, type IconSource } from "@fdash-app/ui-kit";
import { createElement } from "react";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import type { ModuleHost } from "./web-module.ts";

/**
 * A command a module shows as an item (m6-change-amplification B3): its icon and whether it can
 * run now come from the command, never from the module; it fits a `MenuItem` and a
 * `MenuItemAction`. `command-items.test.ts` in tooling/architecture fails on a module that builds
 * such an item from the command state by hand.
 */
export interface CommandItem {
  readonly id: string;
  readonly label: string;
  readonly icon: IconSource;
  readonly disabled: boolean;
  readonly separatorBefore?: true;
}

export interface CommandItemOptions {
  /** The item's id; the command id by default. */
  readonly id?: string;
  readonly label: string;
  /** Added to the command context (a bookmark or a set as `targetItem`). */
  readonly extra?: RunExtra;
  readonly separatorBefore?: boolean;
}

/** A command as an item of a menu (or a menu item's trailing button). */
export function commandItem(
  host: Pick<ModuleHost, "commandState">,
  commandId: string,
  options: CommandItemOptions,
): CommandItem {
  const state = host.commandState(commandId, options.extra);
  return {
    id: options.id ?? commandId,
    label: options.label,
    icon: state.icon,
    disabled: !state.enabled,
    ...(options.separatorBefore === true ? { separatorBefore: true as const } : {}),
  };
}

/**
 * A command as a button after a choice (a bookmark's Remove): pressing it runs the command with
 * `extra`, after `before` (closing the view it sits in).
 */
export function commandChoiceAction(
  host: Pick<ModuleHost, "commandState" | "run">,
  commandId: string,
  options: CommandItemOptions & { readonly before?: () => void },
): ChoiceAction {
  const item = commandItem(host, commandId, options);
  return {
    id: item.id,
    label: item.label,
    icon: createElement(Glyph, { source: item.icon }),
    ...(item.disabled ? { disabled: true } : {}),
    onSelect: () => {
      options.before?.();
      host.run(commandId, options.extra);
    },
  };
}
