/**
 * What the app header and the function-key bar offer (brief 11.4, 11.6, 11.7 item 1): command ids
 * with the label to show, decided here once. Every layout draws them in its own way (text buttons
 * or icon buttons in its header, its own bottom bar) and runs the chosen id through the command
 * registry, so a new header action or function key is one entry here.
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

/**
 * The header's commands, in order: upload and settings. Bookmarks open from the star of each path
 * row (the hotlist), so the header has none. Jobs open from the jobs bar's "All jobs" button while
 * something is pending (`jobsBarAllItem`, owner decision 2026-12-21, which replaced the header's
 * jobs button), or with their key.
 */
export const HEADER_ENTRIES: readonly BarEntry[] = [
  { commandId: "file.upload", labelKey: "app.upload" },
  { commandId: "settings.open", labelKey: "app.settings" },
];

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

/** The header's items now. */
export function headerItems(isEnabled: (commandId: string) => boolean): readonly BarItem[] {
  return withEnablement(HEADER_ENTRIES, isEnabled);
}

/** The function-key bar's items now. */
export function functionKeyItems(isEnabled: (commandId: string) => boolean): readonly BarItem[] {
  return withEnablement(FUNCTION_KEY_ENTRIES, isEnabled);
}
