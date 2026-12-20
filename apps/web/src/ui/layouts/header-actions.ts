import type { IconName } from "@fdash/ui-kit";
import type { BarItem, CommandIcon } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { iconOf } from "../command-icon.ts";

/** A header command as every header draws it (as text or as an icon named by `label`). */
export interface HeaderAction {
  readonly commandId: string;
  readonly label: string;
  readonly icon: IconName;
  readonly enabled: boolean;
}

/** The header's actions (`headerItems`, web-core) with their labels and their commands' icons. */
export function headerActions(
  t: TFunction,
  items: readonly BarItem[],
  commandOf: (commandId: string) => { readonly icon?: CommandIcon } | undefined,
): HeaderAction[] {
  return items.map(
    (item): HeaderAction => ({
      commandId: item.commandId,
      label: t(item.labelKey),
      icon: iconOf(commandOf(item.commandId)),
      enabled: item.enabled,
    }),
  );
}
