import type { IconName } from "@fdash/ui-kit";
import type { BarItem } from "@fdash/web-core";
import type { TFunction } from "i18next";

/** A header command as every header draws it (as text or as an icon named by `label`). */
export interface HeaderAction {
  readonly commandId: string;
  readonly label: string;
  readonly icon: IconName;
  readonly enabled: boolean;
}

/** The icon of each header command. */
const HEADER_ICONS: Readonly<Record<string, IconName>> = {
  "file.upload": "upload",
  "settings.open": "settings",
};

/** The header's actions (`headerItems`, web-core) with their labels and icons. */
export function headerActions(t: TFunction, items: readonly BarItem[]): HeaderAction[] {
  return items.map(
    (item): HeaderAction => ({
      commandId: item.commandId,
      label: t(item.labelKey),
      icon: HEADER_ICONS[item.commandId] ?? "more",
      enabled: item.enabled,
    }),
  );
}
