import type { IconSource } from "@fdash/ui-kit";
import type { BarBadge, BarItem } from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { CommandView } from "../command-icon.ts";

/** A header command as every header draws it (as text or as an icon named by `name`). */
export interface HeaderAction {
  readonly commandId: string;
  /** The text shown (or the icon's tooltip when no `name` differs). */
  readonly label: string;
  /** The accessible name: the label and what its counts mean ("Jobs (2 running, 1 failed)"). */
  readonly name: string;
  readonly icon: IconSource;
  readonly enabled: boolean;
  /** Counts drawn on the button (the jobs button's badges); empty for most. */
  readonly badges: readonly BarBadge[];
  /** A button that shows and hides a panel (the jobs): whether it is open, and the panel's id. */
  readonly disclosure?: Disclosure;
}

/** What a toggle button opens: `aria-expanded`, and `aria-controls` while open. */
export interface Disclosure {
  readonly expanded: boolean;
  readonly controls: string;
}

/**
 * The header's actions (`headerItems`, web-core) with their labels and their commands' icons as
 * the state selects them (`viewOf`, `commandView`).
 */
export function headerActions(
  t: TFunction,
  items: readonly BarItem[],
  viewOf: (commandId: string) => CommandView,
  disclosureOf: (commandId: string) => Disclosure | undefined = () => undefined,
): HeaderAction[] {
  return items.map((item): HeaderAction => {
    const label = t(item.labelKey);
    const counts = (item.nameParts ?? []).map((part) => t(part.labelKey, { count: part.count }));
    const disclosure = disclosureOf(item.commandId);
    return {
      commandId: item.commandId,
      label,
      name: counts.length === 0 ? label : t("app.namedCounts", { label, counts: counts.join(", ") }),
      icon: viewOf(item.commandId).icon,
      enabled: item.enabled,
      badges: item.badges ?? [],
      ...(disclosure === undefined ? {} : { disclosure }),
    };
  });
}

/** The header's jobs button (`jobs.toggle`) opens the jobs list: open or not, and its id. */
export function jobsDisclosure(jobs: {
  readonly open: boolean;
  readonly panelId: string;
}): (commandId: string) => Disclosure | undefined {
  return (commandId) =>
    commandId === "jobs.toggle" ? { expanded: jobs.open, controls: jobs.panelId } : undefined;
}
