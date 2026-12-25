import { KeyChordSchema } from "@fdash-app/contracts";
import { tabKeys } from "../tab-kinds/tab-questions.ts";
import type { TabState } from "../workspace/workspace-state.ts";
import type { Keymap } from "./keymap.ts";

/**
 * What fdash still does while a page has the focus: tabs, the other panel, the jobs, the viewer. Copy
 * has nothing to act on there, but its F5 left to the browser would load the whole app again.
 */
const COMMANDS = /^(?:tab\.|viewer\.|panel\.focusOther$|jobs\.toggle$|entry\.copy$)/;

/** A key a page has no use for as text or to move the focus: with a modifier, or a function key. */
const TAKEN_FROM_PAGES = /(?:^|\+)(?:Ctrl|Alt|Meta)\+|^(?:Shift\+)?F\d+$/;

/**
 * The keys a tab's page hands back to fdash (`init.appKeys`), chord to command id: those of the tab's
 * kind and those of {@link COMMANDS}. All others are the page's; a file command has nothing to act
 * on there anyway.
 */
export function pageKeys(
  tab: TabState,
  keymap: Pick<Keymap, "bound" | "chordsOf">,
): ReadonlyMap<string, string> {
  const keys = new Map<string, string>();
  for (const [chord, commandId] of keymap.bound) {
    if (!COMMANDS.test(commandId) || !TAKEN_FROM_PAGES.test(chord)) continue;
    if (KeyChordSchema.safeParse(chord).success) keys.set(chord, commandId);
  }
  for (const [chord, commandId] of tabKeys(tab, keymap.chordsOf)) keys.set(chord, commandId);
  return keys;
}
