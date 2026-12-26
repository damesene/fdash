import { SCREEN_LIMITS } from "@fdash-app/contracts";
import type { RowWindow } from "./description.ts";

/** Rows asked for on both sides of those in view, and how near the end of them one may come before more are asked for. */
const AROUND = 80;
const NEAR = 30;
/** Windows begin at multiples of this, so scrolling a little back and forth asks for nothing. */
const STEP = 20;

/** What a plugin describes before it was asked. */
export const FIRST_ROWS: RowWindow = { from: 0, count: 60, n: 0 };

/** The rows to ask for when those from `first` up to `end` are in view; `undefined` when the ones asked for do. */
export function rowsWanted(
  { first, end }: { readonly first: number; readonly end: number },
  rowCount: number,
  asked: Pick<RowWindow, "from" | "count">,
): Pick<RowWindow, "from" | "count"> | undefined {
  const isEnough =
    Math.max(0, first - NEAR) >= asked.from && Math.min(rowCount, end + NEAR) <= asked.from + asked.count;
  if (isEnough) return undefined;
  const from = Math.max(0, Math.floor((first - AROUND) / STEP) * STEP);
  const count = Math.min(SCREEN_LIMITS.rowsAtOnce, Math.ceil((end + AROUND - from) / STEP) * STEP);
  return { from, count };
}
