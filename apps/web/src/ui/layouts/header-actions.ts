import type { IconSource } from "@fdash/ui-kit";
import type { BarItem } from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { CommandView } from "../command-icon.ts";

/** A header command as every header draws it (as text or as an icon named by `label`). */
export interface HeaderAction {
  readonly commandId: string;
  readonly label: string;
  readonly icon: IconSource;
  readonly enabled: boolean;
}

/**
 * The header's actions (`headerItems`, web-core) with their labels and their commands' icons as
 * the state selects them (`viewOf`, `commandView`).
 */
export function headerActions(
  t: TFunction,
  items: readonly BarItem[],
  viewOf: (commandId: string) => CommandView,
): HeaderAction[] {
  return items.map(
    (item): HeaderAction => ({
      commandId: item.commandId,
      label: t(item.labelKey),
      icon: viewOf(item.commandId).icon,
      enabled: item.enabled,
    }),
  );
}
