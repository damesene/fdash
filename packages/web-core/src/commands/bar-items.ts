/**
 * What the app header and the function-key bar offer (brief 11.4, 11.6, 11.7 item 1): command ids
 * with the label to show, decided here once. Every layout draws them in its own way (text buttons
 * or icon buttons in its header, its own bottom bar) and runs the chosen id through the command
 * registry, so a new header action or function key is one entry here.
 */

/** A command a bar offers, the i18next key of its label, and whether it can run now. */
export interface BarItem {
  readonly commandId: string;
  readonly labelKey: string;
  readonly enabled: boolean;
}

interface BarEntry {
  readonly commandId: string;
  readonly labelKey: string;
}

/** The header's commands, in order: upload, the jobs drawer, bookmarks, settings. */
export const HEADER_ENTRIES: readonly BarEntry[] = [
  { commandId: "file.upload", labelKey: "app.upload" },
  { commandId: "jobs.toggle", labelKey: "app.jobs" },
  { commandId: "bookmarks.show", labelKey: "app.bookmarks" },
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
