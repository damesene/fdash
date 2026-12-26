import { NOTHING_DESCRIBED, type ScreenDescription } from "./description.ts";
import type { Draft } from "./drafts.ts";
import type { ScreenNotice } from "./notices.ts";
import type { TableView } from "./table-view.ts";

/** What a user interface draws. A new object for every change, so a drawing may compare. */
export interface ScreenView {
  readonly screen: ScreenDescription;
  /** By the id of a field, or by `cellKey`: what stands there instead of the plugin's value. */
  readonly drafts: ReadonlyMap<string, Draft>;
  readonly tables: ReadonlyMap<string, TableView>;
  /** Sections the user folded or opened. */
  readonly folded: ReadonlyMap<string, boolean>;
  /** What fdash itself has to tell, above the screen. */
  readonly notices: readonly ScreenNotice[];
  /** Dialogs that came by themselves: they must not take a key that was meant for something else. */
  readonly unasked: ReadonlySet<string>;
}

export const NOTHING_SHOWN: ScreenView = {
  screen: NOTHING_DESCRIBED,
  drafts: new Map(),
  tables: new Map(),
  folded: new Map(),
  notices: [],
  unasked: new Set(),
};
