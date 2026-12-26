import type { ActionBarButton } from "@fdash-app/ui-kit";
import {
  actionBarItems,
  type CommandRegistry,
  MENU_OPENING_COMMANDS,
  menuCommandIds,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ActionBarState } from "../features/shell/use-action-bar.ts";
import { type AppContext, menuState } from "./app-shell-parts.ts";
import { commandView } from "./command-icon.ts";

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
  const state = menuState(registry, context, hasDraft, actionBar);
  return actionBarItems(state).map((item): ActionBarButton => {
    if (item.kind === "command") {
      return {
        id: item.commandId,
        ...commandView(t, registry, item.commandId, context),
        enabled: item.enabled,
        ...(MENU_OPENING_COMMANDS[item.commandId] === undefined ? {} : { menu: true }),
      };
    }
    return {
      id: "menu:more",
      label: t("menus.more"),
      icon: "more",
      // The menu also lists the plugins' commands, which are not among the bar's left over ones.
      enabled: menuCommandIds("more", state).length > 0,
      menu: true,
    };
  });
}
