/**
 * The bottom action bar of the single layout (brief 11.7 item 7, redesigned after MiXplorer, owner
 * decision 2026-12-20). It holds command ids, resolved and run through the command registry like
 * keys and menus; this module only decides which ids the bar shows and which go to its menus.
 */

/** Menus the bar opens: sorting, the selection's options and every other command ("More"). */
export type ActionBarMenu = "sort" | "selection" | "more";

export type ActionBarItem =
  | { readonly kind: "command"; readonly commandId: string; readonly enabled: boolean }
  | {
      readonly kind: "menu";
      readonly menu: ActionBarMenu;
      /** The menu's commands, in the order shown. */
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

/** Commands on the bar outside selection mode, before Paste and More. */
const BROWSING_COMMAND_IDS = ["view.toggleHidden", "folder.create", "view.refresh"] as const;

/** Commands on the bar in selection mode, before More. */
const SELECTION_COMMAND_IDS = [
  "entry.delete",
  "clipboard.copy",
  "clipboard.cut",
  "entry.rename",
  "selection.info",
] as const;

export interface ActionBarInput {
  /** Whether the shown tab is in selection mode (a selection exists). */
  readonly selectionMode: boolean;
  readonly selectionCount: number;
  /** Whether a clipboard draft exists (Paste is shown only then). */
  readonly hasDraft: boolean;
  /** Ids of the commands "More" may list that are enabled now, in the order it lists them. */
  readonly enabledCommandIds: readonly string[];
  /** Whether a command on the bar can run now (the bar's own commands need not be in More's list). */
  readonly isEnabled: (commandId: string) => boolean;
}

/**
 * In selection mode (after Done and the selection's count, which the app draws): Delete, Copy, Cut,
 * Rename (enabled for one item only), Info, More. Outside it: View (hidden files), New folder,
 * Refresh, Sort, Select all, Paste (with a draft), More. "More" lists every other enabled command
 * (Copy to, Move to, Paste, plugin commands); commands on the bar are not repeated there.
 */
export function actionBar(input: ActionBarInput): readonly ActionBarItem[] {
  const command = (commandId: string, extra = true): ActionBarItem => ({
    kind: "command",
    commandId,
    enabled: extra && input.isEnabled(commandId),
  });
  const shown: ActionBarItem[] = input.selectionMode
    ? SELECTION_COMMAND_IDS.map((id) => command(id, id !== "entry.rename" || input.selectionCount === 1))
    : [
        ...BROWSING_COMMAND_IDS.map((id) => command(id)),
        { kind: "menu", menu: "sort", commandIds: SORT_COMMAND_IDS },
        command("selection.all"),
        ...(input.hasDraft ? [command("clipboard.paste")] : []),
      ];
  const onBar = new Set([
    ...shown.flatMap((item) => (item.kind === "command" ? [item.commandId] : item.commandIds)),
    // The selection menu is reached from the selected count in selection mode.
    ...(input.selectionMode ? SELECTION_MENU_COMMAND_IDS : []),
  ]);
  // Rename for several items cannot run; it stays on the bar, disabled, and More does not list it.
  const more = input.enabledCommandIds.filter((id) => !onBar.has(id));
  return [...shown, { kind: "menu", menu: "more", commandIds: more }];
}
