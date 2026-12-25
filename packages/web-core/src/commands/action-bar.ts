/**
 * The bottom action bar of the single layout (brief 11.7 item 7, redesigned after MiXplorer, owner
 * decisions 2026-12-20). It holds command ids, resolved and run through the command registry like
 * keys and menus; this module decides which ids the bar shows as icons and which More lists: the
 * user's ordered list of the mode (`action-bar-order.ts`), split by the slots the bar has.
 */
import { ENABLED_MODULES } from "../modules/registry.ts";
import { type ActionBarMode, type ActionBarOrder, splitActionBar } from "./action-bar-order.ts";
import { isPluginCommandId } from "./plugin-command-id.ts";

/** Menus the bar opens: sorting, the selection's options and the rest of the list ("More"). */
export type ActionBarMenu = "sort" | "selection" | "more";

export type ActionBarItem =
  | {
      readonly kind: "command";
      readonly commandId: string;
      readonly enabled: boolean;
      /** The command opens this menu; on the bar it drops down from the button. */
      readonly menu?: "sort";
    }
  | {
      readonly kind: "menu";
      readonly menu: "more";
      /** The menu's commands, in the order shown (those that can not run now too). */
      readonly commandIds: readonly string[];
    };

/** Commands of the "Sort" menu. */
export const SORT_COMMAND_IDS: readonly string[] = [
  "view.sortBy.name",
  "view.sortBy.ext",
  "view.sortBy.size",
  "view.sortBy.mtime",
];

/**
 * Commands of the selection menu (opened from the selected count). "Select by pattern" is not
 * listed: fdash has no such command yet.
 */
export const SELECTION_MENU_COMMAND_IDS: readonly string[] = ["selection.all", "selection.invert"];

/** Commands of the lists that open a menu instead of acting (`view.sortMenu`: Sort). */
export const MENU_OPENING_COMMANDS: Readonly<Record<string, "sort">> = { "view.sortMenu": "sort" };

export interface ActionBarInput {
  /** Whether the shown tab is in selection mode (a selection exists). */
  readonly selectionMode: boolean;
  /** Whether a clipboard draft exists (Paste is in the list only then). */
  readonly hasDraft: boolean;
  /** The user's lists, complete (`decodeActionBarOrder`). */
  readonly order: ActionBarOrder;
  /** Button slots of the bar in this mode, More included (measured by the bar). */
  readonly slots: number;
  /** Whether a command can run now. */
  readonly isEnabled: (commandId: string) => boolean;
}

/**
 * Commands listed (on the bar, in More and in the menus) only while they can run: the core's
 * Download, which applies to one file (owner decision 2026-12-21: Download of a folder or several
 * items comes from a module, hidden without a plugin that packs them, ADR-0033), moving a tab to a
 * window of its own (viewers only, not on touch, ADR-0038), and module entries marked `onlyWhenEnabled`.
 */
export const LISTED_ONLY_WHEN_ENABLED: ReadonlySet<string> = new Set([
  "entry.download",
  "tab.detach",
  ...ENABLED_MODULES.actionBar
    .filter((entry) => entry.onlyWhenEnabled === true)
    .map((entry) => entry.commandId),
  ...ENABLED_MODULES.menus.filter((entry) => entry.onlyWhenEnabled === true).map((entry) => entry.commandId),
]);

/** Whether an item of a list shows on the bar or in More now: Paste only while a draft exists. */
export function shownOnBar(commandId: string, hasDraft: boolean): boolean {
  return commandId !== "clipboard.paste" || hasDraft;
}

/**
 * The list the bar shows in a mode: the user's order without what does not show now. A plugin
 * command the user put in the list shows only where it can run (owner 2026-12-21): hidden, like
 * in the menus (ADR-0025), where its `when` clause does not hold (Unpack on a text file) and while
 * its plugin is disabled or uninstalled (not registered); the items after it move up, as they do
 * for Paste without a draft, so the bar never holds a button that cannot apply. The same holds for
 * {@link LISTED_ONLY_WHEN_ENABLED}.
 */
function actionBarList(input: Pick<ActionBarInput, "selectionMode" | "hasDraft" | "order" | "isEnabled">): {
  readonly mode: ActionBarMode;
  readonly ids: readonly string[];
} {
  const mode: ActionBarMode = input.selectionMode ? "selection" : "browsing";
  return {
    mode,
    ids: input.order[mode].filter(
      (id) =>
        shownOnBar(id, input.hasDraft) &&
        ((!isPluginCommandId(id) && !LISTED_ONLY_WHEN_ENABLED.has(id)) || input.isEnabled(id)),
    ),
  };
}

/**
 * The bar's icons, then More: the first items of the mode's list that fit (`slots` less the one
 * More keeps), the rest in More in list order, so nothing shows twice. Items that cannot run now
 * stay in place, disabled. In selection mode Done and the selected count come first (the app
 * draws them).
 */
export function actionBar(input: ActionBarInput): readonly ActionBarItem[] {
  const { bar, more } = splitActionBar(actionBarList(input).ids, input.slots);
  const shown = bar.map((commandId): ActionBarItem => {
    const menu = MENU_OPENING_COMMANDS[commandId];
    return {
      kind: "command",
      commandId,
      enabled: input.isEnabled(commandId),
      ...(menu === undefined ? {} : { menu }),
    };
  });
  return [...shown, { kind: "menu", menu: "more", commandIds: more }];
}
