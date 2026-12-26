import type { CarriedText, CarriedTexts } from "@fdash-app/contracts";
import type { ScreenView } from "./screen-view.ts";
import type { Unstored } from "./unstored.ts";

/** What a session leaves to the one that shows the tab after it: what was typed and not stored, and what fdash told. */
export interface Left {
  readonly view: Pick<ScreenView, "notices">;
  unstored(): readonly Unstored[];
}

/** A text that nobody stored: the plugin refused it, never heard of it as it is no number, or ended before it answered. */
export function carriedText({ id, type, label, isWaiting, draft: { value, cell } }: Unstored): CarriedText {
  return {
    id,
    type,
    label,
    value,
    ...(cell === undefined ? {} : { cell: { row: cell.row, column: cell.column } }),
    ...(isWaiting ? { isWaiting } : {}),
  };
}

/** What came from the other window, for the session that goes on here. */
export function leftOf({ texts, notices }: CarriedTexts): Left {
  const unstored = texts.map(
    ({ id, type, label, value, cell, isWaiting = false }): Unstored => ({
      id,
      type,
      label,
      draft: { value, ...(cell === undefined ? {} : { cell: { table: id, ...cell } }) },
      mayReturn: true,
      isWaiting,
    }),
  );
  return { view: { notices }, unstored: () => unstored };
}
