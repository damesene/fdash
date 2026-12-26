import type { ScreenRows, ScreenUpdate } from "@fdash-app/contracts";
import type { Description } from "./description.ts";
import { defined } from "./wire.ts";

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
const some = <T>(list: T[]) => (list.length === 0 ? undefined : list);

/** What to tell of a drawing to who has the one before; all of it without one. */
export function changesOf(
  before: Description | undefined,
  after: Description,
): Pick<ScreenUpdate, "elements" | "removed" | "rows"> {
  const elements = [...after.elements.values()].filter(
    (element) => !isSame(before?.elements.get(element.id), element),
  );
  const removed = [...(before?.elements.keys() ?? [])].filter((id) => !after.elements.has(id));
  const rows = [...after.tables].flatMap(([table, inView]) =>
    runsOf(table, inView, before?.tables.get(table)),
  );
  return defined({ elements: some(elements), removed: some(removed), rows: some(rows) });
}

type InView = { readonly from: number; readonly rows: readonly ScreenRows["rows"][number][] };

/** The rows that are others than before, those beside each other together. */
function runsOf(table: string, { from, rows }: InView, before: InView | undefined): ScreenRows[] {
  const runs: ScreenRows[] = [];
  for (const [index, row] of rows.entries()) {
    const place = from + index;
    if (before !== undefined && isSame(before.rows[place - before.from], row)) continue;
    const last = runs.at(-1);
    if (last !== undefined && last.from + last.rows.length === place) last.rows.push(row);
    else runs.push({ table, from: place, rows: [row] });
  }
  return runs;
}
