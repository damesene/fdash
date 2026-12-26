import { clampSplit, splitBounds } from "../layout/split.ts";

/** From this width on, in rem, the details of a split stand beside what they belong to. */
const SPLIT_FROM = 64;
/** Below this width a table shows its `narrow` columns below the first one, or not at all, and a footer no quiet texts. */
const NARROW_BELOW = 34;

/** What stands left of the border to the details, in percent, by the share the details want. */
const BORDER = { less: 100 * (2 / 3), half: 50, more: 100 / 3 } as const;
/** The least width of each side, in rem. */
const LEAST_SIDE = 20;

/** Where the border to the details stands in a tab of this width; `moved` is where the user put it. */
export function detailsBorder(
  widthInRem: number,
  share: "less" | "more" | undefined,
  moved: number | undefined,
): { readonly ratio: number; readonly min: number; readonly max: number; readonly least: number } {
  const ratio = clampSplit(moved ?? BORDER[share ?? "half"], widthInRem, LEAST_SIDE);
  return { ratio, ...splitBounds(widthInRem, LEAST_SIDE), least: LEAST_SIDE };
}

/** What the width of the tab allows; only the functions here decide by it, never the author nor a drawn part. */
export const standBeside = (widthInRem: number): boolean => widthInRem >= SPLIT_FROM;
export const isNarrowTable = (widthInRem: number): boolean => widthInRem < NARROW_BELOW;
export const showsNotes = (widthInRem: number): boolean => widthInRem >= NARROW_BELOW;

/** How many buttons of a toolbar stand in it, given the widths of all and of the menu that takes the others. */
export function fitting(
  widths: readonly number[],
  {
    room,
    gap,
    menu,
    always,
  }: {
    readonly room: number;
    readonly gap: number;
    readonly menu: number;
    readonly always: ReadonlySet<number>;
  },
): ReadonlySet<number> {
  const all = new Set(widths.keys());
  const sizeOf = (shown: ReadonlySet<number>) =>
    [...shown].reduce((sum, at) => sum + (widths[at] ?? 0), 0) + Math.max(0, shown.size - 1) * gap;
  if (sizeOf(all) <= room) return all;
  const shown = new Set(all);
  for (const at of [...all].reverse()) {
    if (sizeOf(shown) + gap + menu <= room) break;
    if (!always.has(at)) shown.delete(at);
  }
  return shown;
}
