import type { ActionBarButton, IconName } from "@fdash/ui-kit";
import { actionBarItems, type CommandRegistry, MENU_OPENING_COMMANDS } from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { ActionBarState } from "../features/shell/use-action-bar.ts";
import { type AppContext, menuState } from "./app-shell-parts.ts";

/**
 * The icon of each command the action bar's lists hold (labels are the command titles); the bar
 * and the "Action bar" settings page draw them.
 */
const BAR_ICONS: Readonly<Record<string, IconName>> = {
  "clipboard.copy": "copy",
  "clipboard.cut": "cut",
  "clipboard.paste": "paste",
  "entry.delete": "delete",
  "entry.download": "download",
  "entry.rename": "rename",
  "file.upload": "upload",
  "folder.create": "newFolder",
  "selection.all": "selectAll",
  "selection.info": "info",
  "selection.invert": "invert",
  "view.refresh": "refresh",
  "view.sortMenu": "sort",
  "view.toggleHidden": "view",
};

/** The icon of an action bar command ("More" for one without its own, such as a plugin's). */
export function actionBarIcon(commandId: string): IconName {
  return BAR_ICONS[commandId] ?? "more";
}

/**
 * The bottom action bar's buttons (brief 11.7 item 7): the icons that fit, then More (key
 * `menu:more`). A command that opens a menu (Sort) is marked, so it drops its menu down from itself.
 */
export function actionBarButtons(
  t: TFunction,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
  actionBar: ActionBarState,
): readonly ActionBarButton[] {
  return actionBarItems(menuState(registry, context, hasDraft, actionBar)).map((item): ActionBarButton => {
    if (item.kind === "command") {
      return {
        key: item.commandId,
        label: t(registry.get(item.commandId)?.titleKey ?? item.commandId),
        icon: actionBarIcon(item.commandId),
        enabled: item.enabled,
        ...(MENU_OPENING_COMMANDS[item.commandId] === undefined ? {} : { menu: true }),
      };
    }
    return {
      key: "menu:more",
      label: t("menus.more"),
      icon: "more",
      enabled: item.commandIds.length > 0,
      menu: true,
    };
  });
}
