import type { IconName, IconSource } from "@fdash-app/ui-kit";
import {
  type CommandIcon,
  type CommandRegistry,
  commandIcon,
  commandLook,
  lookTitle,
  type WhenContextSource,
  whenLookup,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";

/**
 * A command's icon as ui-kit draws it (owner decision 2026-12-20: every action has an icon and a
 * title): the icon by meaning, or a plugin's own SVG, with the plugin badge for a plugin's command
 * (ADR-0026). The command names its icon in web-core; the assignment below fails to compile if
 * web-core names an icon ui-kit does not know, and `command-icon.test.ts` checks the same at run
 * time.
 */
export function iconOf(
  command:
    | { readonly icon?: CommandIcon; readonly iconSvg?: string; readonly fromPlugin?: boolean }
    | undefined,
): IconSource {
  const name: IconName = commandIcon(command);
  if (command?.iconSvg === undefined && command?.fromPlugin !== true) return name;
  return {
    name,
    ...(command.iconSvg === undefined ? {} : { svg: command.iconSvg }),
    plugin: command.fromPlugin === true,
  };
}

/** A command's label and icon as menus, bars and tooltips show them. */
export interface CommandView {
  readonly label: string;
  readonly icon: IconSource;
}

/**
 * How a command shows now (web-core `commandLook`): with `context`, the variant its state selects
 * ("Hide hidden files" while they are shown); without it, its own title and icon.
 */
export function commandView<Context extends WhenContextSource>(
  t: TFunction,
  registry: CommandRegistry<Context>,
  commandId: string,
  context?: Context,
): CommandView {
  const look = commandLook(
    registry.get(commandId),
    commandId,
    context === undefined ? undefined : whenLookup(context),
  );
  return { label: lookTitle(t, look), icon: iconOf(look) };
}
