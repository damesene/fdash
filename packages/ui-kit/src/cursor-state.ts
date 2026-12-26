import { cn } from "./cn.ts";

export type RowCursor = "none" | "active" | "inactive";

/**
 * The cursor, as in Total Commander: in the active panel a pale accent fill with a solid accent
 * outline inside the row, in the other one a dashed muted outline and no fill. Fill, outline
 * colour and outline style are theme tokens (`--fd-cursor-*`, `--fd-cursor-inactive-*`). Drawn
 * with a fine pointer, and on any input once a key was pressed in the focused listbox
 * (`data-keyed`, a phone or tablet with a keyboard; m6-accessibility item 4): the cursor row is the list's focus
 * indicator. On touch alone there is no keyboard to steer it, so it is not drawn.
 */
export function cursorState(cursor: RowCursor): string | false {
  if (cursor === "none") return false;
  return cursor === "active"
    ? cn(
        "fine:outline-1 fine:-outline-offset-1 fine:bg-cursor-bg fine:outline-cursor-outline fine:[outline-style:var(--fd-cursor-outline-style)]",
        "group-data-keyed/list:outline-1 group-data-keyed/list:-outline-offset-1 group-data-keyed/list:bg-cursor-bg group-data-keyed/list:outline-cursor-outline group-data-keyed/list:[outline-style:var(--fd-cursor-outline-style)]",
      )
    : cn(
        "fine:outline-1 fine:-outline-offset-1 fine:bg-cursor-inactive-bg fine:outline-cursor-inactive-outline fine:[outline-style:var(--fd-cursor-inactive-outline-style)]",
        "group-data-keyed/list:outline-1 group-data-keyed/list:-outline-offset-1 group-data-keyed/list:bg-cursor-inactive-bg group-data-keyed/list:outline-cursor-inactive-outline group-data-keyed/list:[outline-style:var(--fd-cursor-inactive-outline-style)]",
      );
}
