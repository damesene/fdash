import type { IconSource } from "@fdash/ui-kit";
import type { BarItem } from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { CommandView } from "../command-icon.ts";

/** A header command as every header draws it (as text or as an icon named by `name`). */
export interface HeaderAction {
  readonly commandId: string;
  /** The text shown (or the icon's tooltip when no `name` differs). */
  readonly label: string;
  /** The accessible name: the label, and what its counts mean when it has any. */
  readonly name: string;
  readonly icon: IconSource;
  readonly enabled: boolean;
}

/** A bar item's accessible name: its label and what its counts mean ("All jobs (2 running)"). */
export function itemName(t: TFunction, item: BarItem): string {
  const label = t(item.labelKey);
  const counts = (item.nameParts ?? []).map((part) => t(part.labelKey, { count: part.count }));
  return counts.length === 0 ? label : t("app.namedCounts", { label, counts: counts.join(", ") });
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
  return items.map((item): HeaderAction => {
    const label = t(item.labelKey);
    return {
      commandId: item.commandId,
      label,
      name: itemName(t, item),
      icon: viewOf(item.commandId).icon,
      enabled: item.enabled,
    };
  });
}
