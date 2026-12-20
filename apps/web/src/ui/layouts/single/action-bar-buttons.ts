import type { ActionBarButton, IconName } from "@fdash/ui-kit";
import { actionBarItems, type CommandRegistry } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { type AppContext, menuState } from "../../app-shell-parts.ts";

/** The icon of each command and menu the action bar can show (labels are the command titles). */
const BAR_ICONS: Readonly<Record<string, IconName>> = {
  "clipboard.copy": "copy",
  "clipboard.cut": "cut",
  "clipboard.paste": "paste",
  "entry.delete": "delete",
  "entry.rename": "rename",
  "folder.create": "newFolder",
  "selection.all": "selectAll",
  "selection.info": "info",
  "view.refresh": "refresh",
  "view.toggleHidden": "view",
  "menu:sort": "sort",
  "menu:more": "more",
};

/** The bottom action bar's buttons (brief 11.7 item 7); menus have the keys `menu:<name>`. */
export function actionBarButtons(
  t: TFunction,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
): readonly ActionBarButton[] {
  return actionBarItems(menuState(registry, context, hasDraft)).flatMap((item): ActionBarButton[] => {
    if (item.kind === "command") {
      return [
        {
          key: item.commandId,
          label: t(registry.get(item.commandId)?.titleKey ?? item.commandId),
          icon: BAR_ICONS[item.commandId] ?? "more",
          enabled: item.enabled,
        },
      ];
    }
    // The selection menu opens from the selected count, not from a button of its own.
    if (item.menu === "selection") return [];
    const key = `menu:${item.menu}`;
    return [
      {
        key,
        label: t(`menus.${item.menu}`),
        icon: BAR_ICONS[key] ?? "more",
        enabled: item.commandIds.length > 0,
        menu: true,
      },
    ];
  });
}
