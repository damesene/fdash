/**
 * The bottom action bar of the single layout (brief 11.7 item 7). It holds command ids, resolved
 * and run through the command registry like keys and menus; this module only decides which ids the
 * bar shows and which go to its "More" and "Sort and view" menus.
 */

export type ActionBarItem =
  | { readonly kind: "command"; readonly commandId: string; readonly enabled: boolean }
  | {
      readonly kind: "menu";
      readonly menu: "more" | "sortAndView";
      /** The menu's commands, in the order shown. */
      readonly commandIds: readonly string[];
    };

/** Commands of the "Sort and view" menu. */
export const SORT_AND_VIEW_COMMAND_IDS: readonly string[] = [
  "view.sortBy.name",
  "view.sortBy.ext",
  "view.sortBy.size",
  "view.sortBy.mtime",
  "view.toggleHidden",
  "view.refresh",
];

export interface ActionBarInput {
  /** Whether the shown tab is in selection mode (a selection exists). */
  readonly selectionMode: boolean;
  readonly selectionCount: number;
  /** Whether a clipboard draft exists (Paste is shown only then). */
  readonly hasDraft: boolean;
  /** Ids of the commands enabled now, in the order "More" lists them (`CommandRegistry.available`). */
  readonly enabledCommandIds: readonly string[];
}

/**
 * In selection mode: Copy, Cut, Delete, Rename (one item only), More. Outside: New folder, Paste
 * (with a draft), Sort and view, More. "More" lists every other enabled command (Copy to, Move to,
 * plugin commands); commands on the bar itself are not repeated there.
 */
export function actionBar(input: ActionBarInput): readonly ActionBarItem[] {
  const enabled = new Set(input.enabledCommandIds);
  const command = (commandId: string): ActionBarItem => ({
    kind: "command",
    commandId,
    enabled: enabled.has(commandId),
  });
  const shown: ActionBarItem[] = input.selectionMode
    ? [
        command("clipboard.copy"),
        command("clipboard.cut"),
        command("entry.delete"),
        ...(input.selectionCount === 1 ? [command("entry.rename")] : []),
      ]
    : [
        command("folder.create"),
        ...(input.hasDraft ? [command("clipboard.paste")] : []),
        { kind: "menu", menu: "sortAndView", commandIds: SORT_AND_VIEW_COMMAND_IDS },
      ];
  const onBar = new Set(
    shown.flatMap((item) => (item.kind === "command" ? [item.commandId] : item.commandIds)),
  );
  const more = input.enabledCommandIds.filter((id) => !onBar.has(id));
  return [...shown, { kind: "menu", menu: "more", commandIds: more }];
}
