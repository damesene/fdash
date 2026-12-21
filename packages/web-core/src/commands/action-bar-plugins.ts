/**
 * Plugin commands on the phone's action bar (owner 2026-12-21): the "Action bar" settings page
 * offers the plugin commands a bar of file actions may hold (`pluginBarCommandIds`); the user adds
 * one to a mode's list, moves it like a built-in command and removes it again. A plugin command in
 * a list whose plugin is disabled or uninstalled is not shown (on the page nor on the bar) but
 * keeps its place, so it returns there with its plugin. Pure.
 */
import { type ActionBarMode, type ActionBarOrder, moveActionBarItem } from "./action-bar-order.ts";
import { isPluginCommandId } from "./plugin-command-id.ts";

/**
 * The part of a list shown now: every built-in command, and the plugin commands that are
 * registered (`registered`: their plugin is enabled).
 */
export function presentActionBarList(
  list: readonly string[],
  registered: (commandId: string) => boolean,
): readonly string[] {
  return list.filter((id) => !isPluginCommandId(id) || registered(id));
}

/**
 * The plugin commands the page offers to add to a mode's list: those `offered` (registered, with a
 * bar placement) that the list does not hold yet, in the order given.
 */
export function actionBarCandidates(
  order: ActionBarOrder,
  mode: ActionBarMode,
  offered: readonly string[],
): readonly string[] {
  return offered.filter((id) => isPluginCommandId(id) && !order[mode].includes(id));
}

/** A plugin command added at the end of a mode's list (into More until the user moves it up). */
export function addToActionBar(
  order: ActionBarOrder,
  mode: ActionBarMode,
  commandId: string,
): ActionBarOrder {
  if (!isPluginCommandId(commandId) || order[mode].includes(commandId)) return order;
  return { ...order, [mode]: [...order[mode], commandId] };
}

/** A plugin command taken out of a mode's list; built-in commands always stay in their lists. */
export function removeFromActionBar(
  order: ActionBarOrder,
  mode: ActionBarMode,
  commandId: string,
): ActionBarOrder {
  if (!isPluginCommandId(commandId)) return order;
  return { ...order, [mode]: order[mode].filter((id) => id !== commandId) };
}

/**
 * A move on the page, whose indexes count only the items shown (`presentActionBarList`): the shown
 * items are reordered among the places they take, the hidden ones keep theirs.
 */
export function reorderPresentActionBar(
  order: ActionBarOrder,
  mode: ActionBarMode,
  registered: (commandId: string) => boolean,
  from: number,
  to: number,
): ActionBarOrder {
  const list = order[mode];
  const moved = moveActionBarItem(presentActionBarList(list, registered), from, to);
  let next = 0;
  const merged = list.map((id) => {
    if (isPluginCommandId(id) && !registered(id)) return id;
    const placed = moved[next] ?? id;
    next += 1;
    return placed;
  });
  return { ...order, [mode]: merged };
}
