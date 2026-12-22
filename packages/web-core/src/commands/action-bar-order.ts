/**
 * The phone's action bar as one user-ordered list per mode (owner decision 2026-12-20): the first
 * commands that fit the bar's width are its icons, the rest are in More, in list order, so nothing
 * shows twice. The order is stored in the user settings (`actionBar`, an empty list meaning the
 * default order); this module decodes and encodes it, reorders it and splits it by the number of
 * slots the bar has. Pure; the bar measures its slots, the settings page draws the lists.
 *
 * Plugin commands (owner 2026-12-21) are in a list only where the user added them
 * (`action-bar-plugins.ts`); they are stored by their registry id like the built-in ones, and kept
 * while their plugin is disabled or uninstalled, so they come back to their place with it.
 */
import type { ActionBarContribution } from "../modules/core-module.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { isPluginCommandId } from "./plugin-command-id.ts";

/** Browsing (nothing selected) or selection mode: each has its own list. */
export type ActionBarMode = "browsing" | "selection";

export const ACTION_BAR_MODES: readonly ActionBarMode[] = ["browsing", "selection"];

/**
 * Both lists, complete: every built-in command of the mode exactly once and the plugin commands
 * the user added, in the user's order.
 */
export type ActionBarOrder = Readonly<Record<ActionBarMode, readonly string[]>>;

/**
 * The default order (owner decisions 2026-12-20). Browsing: Paste (only while a draft exists), New
 * folder, Select all, Sort, Refresh, then the actions on the cursor's entry and the folder, and
 * Show hidden files last, so it lands in More ("hidden files only in the menu"). Selection mode:
 * Delete, Copy, Cut, Rename, Properties, then Paste, Download, New folder, Upload, View and Open
 * with (M5 L5: the phone reaches viewers there; Select all and
 * Invert are in the selection menu of the selected count). Each list holds exactly the commands
 * its mode can offer; unknown ids are dropped on decode. A stored empty list means this order, so
 * users who never reordered follow it; a stored order is kept.
 */
const CORE_ACTION_BAR_ORDER: ActionBarOrder = {
  browsing: [
    "clipboard.paste",
    "folder.create",
    "selection.all",
    "view.sortMenu",
    "view.refresh",
    "clipboard.copy",
    "clipboard.cut",
    "entry.rename",
    "entry.delete",
    "entry.download",
    "file.upload",
    "selection.invert",
    "selection.info",
    "view.toggleHidden",
  ],
  selection: [
    "entry.delete",
    "clipboard.copy",
    "clipboard.cut",
    "entry.rename",
    "selection.info",
    "clipboard.paste",
    "entry.download",
    "folder.create",
    "file.upload",
    "entry.view",
    "entry.openWith",
  ],
};

/** The core's lists with the entries of modules, each after the item it names (at the end without it). */
export function withModuleEntries(
  order: ActionBarOrder,
  entries: readonly ActionBarContribution[],
): ActionBarOrder {
  const place = (mode: ActionBarMode): readonly string[] =>
    entries
      .filter((entry) => entry.mode === mode)
      .reduce<readonly string[]>((list, entry) => {
        const after = list.indexOf(entry.after);
        const at = after === -1 ? list.length : after + 1;
        return [...list.slice(0, at), entry.commandId, ...list.slice(at)];
      }, order[mode]);
  return { browsing: place("browsing"), selection: place("selection") };
}

/**
 * The default order of the core and the enabled modules (type to filter adds Filter after Sort,
 * owner decision 2026-12-21).
 */
export const DEFAULT_ACTION_BAR_ORDER: ActionBarOrder = withModuleEntries(
  CORE_ACTION_BAR_ORDER,
  ENABLED_MODULES.actionBar,
);

/** The stored lists (user settings `actionBar`): any ids, empty for the default order. */
export interface StoredActionBarOrder {
  readonly browsing: readonly string[];
  readonly selection: readonly string[];
}

/**
 * A stored list made complete: ids the mode does not offer (removed or unknown built-in commands)
 * and repeats are dropped, built-in commands missing from it (new ones) are appended in the default
 * order. Plugin commands stay where they are, registered now or not.
 */
export function decodeActionBarList(mode: ActionBarMode, stored: readonly string[]): readonly string[] {
  const known = new Set(DEFAULT_ACTION_BAR_ORDER[mode]);
  const kept: string[] = [];
  for (const id of stored) if ((known.has(id) || isPluginCommandId(id)) && !kept.includes(id)) kept.push(id);
  return [...kept, ...DEFAULT_ACTION_BAR_ORDER[mode].filter((id) => !kept.includes(id))];
}

export function decodeActionBarOrder(stored: StoredActionBarOrder): ActionBarOrder {
  return {
    browsing: decodeActionBarList("browsing", stored.browsing),
    selection: decodeActionBarList("selection", stored.selection),
  };
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** What is stored for an order: a list in the default order is stored empty. */
export function encodeActionBarOrder(order: ActionBarOrder): { browsing: string[]; selection: string[] } {
  const encode = (mode: ActionBarMode) =>
    sameList(order[mode], DEFAULT_ACTION_BAR_ORDER[mode]) ? [] : [...order[mode]];
  return { browsing: encode("browsing"), selection: encode("selection") };
}

/** The list with the item at `from` moved to `to` (both clamped into the list). */
export function moveActionBarItem(list: readonly string[], from: number, to: number): readonly string[] {
  const last = list.length - 1;
  const source = Math.min(Math.max(from, 0), last);
  const target = Math.min(Math.max(to, 0), last);
  const item = list[source];
  if (item === undefined || source === target) return list;
  const rest = list.filter((_, index) => index !== source);
  return [...rest.slice(0, target), item, ...rest.slice(target)];
}

/** One mode's list with an item moved. */
export function reorderActionBar(
  order: ActionBarOrder,
  mode: ActionBarMode,
  from: number,
  to: number,
): ActionBarOrder {
  return { ...order, [mode]: moveActionBarItem(order[mode], from, to) };
}

/**
 * How many items of a list are icons on a bar with `slots` button slots: every slot but the one
 * More keeps (More is always there), at least none.
 */
export function iconCount(slots: number): number {
  return Math.max(0, Math.floor(slots) - 1);
}

/** A list split into the bar's icons and the More menu, in list order. */
export function splitActionBar(
  ids: readonly string[],
  slots: number,
): { readonly bar: readonly string[]; readonly more: readonly string[] } {
  const count = iconCount(slots);
  return { bar: ids.slice(0, count), more: ids.slice(count) };
}

/**
 * Button slots of a bar `widthPx` wide when each slot takes `slotPx` (a button and the gap after
 * it) and `reservedPx` go to other parts (padding; Done and the selected count in selection mode).
 * For a bar not shown on this screen (the settings page on a wide window) and before the bar
 * measured itself.
 */
export function estimateActionBarSlots(widthPx: number, slotPx: number, reservedPx: number): number {
  if (slotPx <= 0) return 1;
  return Math.max(1, Math.floor((widthPx - reservedPx) / slotPx));
}

/**
 * Where More starts in a whole list (the settings page's marker line): after the first
 * `iconCount(slots)` items that show on the bar now; an item that does not show (`hidden`: Paste
 * without a draft) takes no slot. Equals the list's length when everything fits.
 */
export function moreStartsAt(ids: readonly string[], slots: number, hidden: (id: string) => boolean): number {
  let icons = iconCount(slots);
  for (const [index, id] of ids.entries()) {
    if (hidden(id)) continue;
    if (icons === 0) return index;
    icons -= 1;
  }
  return ids.length;
}

/** Whether two orders are the same (the settings page saves only a change). */
export function sameActionBarOrder(a: ActionBarOrder, b: ActionBarOrder): boolean {
  return ACTION_BAR_MODES.every((mode) => sameList(a[mode], b[mode]));
}
