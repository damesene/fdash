/**
 * What the function-key bar offers (brief 11.6) and the shape of a bar's items: command ids with
 * the label to show, decided here once. A layout draws them in its own bottom bar and runs the
 * chosen id through the command registry, so a new function key is one entry here. The header
 * offers no commands of its own: its app menu is a command menu (`APP_MENU_COMMAND_IDS`, owner
 * decision 2026-12-21).
 */

/** A count drawn on a bar item (the jobs bar's All jobs button); `danger`: something failed. */
export interface BarBadge {
  readonly count: number;
  readonly tone: "default" | "danger";
}

/** A part of an item's accessible name after its label: the i18next key of a count ("2 running"). */
interface BarNamePart {
  readonly labelKey: string;
  readonly count: number;
}

/** A command a bar offers, the i18next key of its label, and whether it can run now. */
export interface BarItem {
  readonly commandId: string;
  readonly labelKey: string;
  readonly enabled: boolean;
  /** Counts drawn on the item, in order. */
  readonly badges?: readonly BarBadge[];
  /** What the counts mean, said after the label in the accessible name. */
  readonly nameParts?: readonly BarNamePart[];
}

interface BarEntry {
  readonly commandId: string;
  readonly labelKey: string;
}

/** The function keys, in order; viewing arrives with plugins (M5). */
export const FUNCTION_KEY_ENTRIES: readonly BarEntry[] = [
  { commandId: "entry.rename", labelKey: "functionKeys.rename" },
  { commandId: "entry.view", labelKey: "functionKeys.view" },
  { commandId: "entry.copy", labelKey: "functionKeys.copy" },
  { commandId: "entry.move", labelKey: "functionKeys.move" },
  { commandId: "folder.create", labelKey: "functionKeys.newFolder" },
  { commandId: "entry.delete", labelKey: "functionKeys.delete" },
];

const withEnablement = (entries: readonly BarEntry[], isEnabled: (commandId: string) => boolean) =>
  entries.map((entry): BarItem => ({ ...entry, enabled: isEnabled(entry.commandId) }));

/** The function-key bar's items now. */
export function functionKeyItems(isEnabled: (commandId: string) => boolean): readonly BarItem[] {
  return withEnablement(FUNCTION_KEY_ENTRIES, isEnabled);
}
