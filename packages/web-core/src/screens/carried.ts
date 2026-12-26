import type { CarriedScreen, CarriedText } from "@fdash-app/contracts";
import type { ScreenView } from "./screen-view.ts";
import type { Unstored } from "./unstored.ts";

/** What a session leaves to the one that shows the tab after it: what was typed and not stored, and what fdash told. */
export interface Left {
  readonly view: Pick<ScreenView, "notices">;
  unstored(): readonly Unstored[];
}

/** A text that a settled session still has: the plugin refused it, or never heard of it as it is no number. */
export function carriedText({ id, type, label, draft: { value, cell } }: Unstored): CarriedText {
  return {
    id,
    type,
    label,
    value,
    ...(cell === undefined ? {} : { cell: { row: cell.row, column: cell.column } }),
  };
}

/** What came from the other window, for the session that goes on here. */
export function leftOf({ texts, notices }: Pick<CarriedScreen, "texts" | "notices">): Left {
  const unstored = texts.map(
    ({ id, type, label, value, cell }): Unstored => ({
      id,
      type,
      label,
      draft: { value, ...(cell === undefined ? {} : { cell: { table: id, ...cell } }) },
      mayReturn: true,
      isWaiting: false,
    }),
  );
  return { view: { notices }, unstored: () => unstored };
}
