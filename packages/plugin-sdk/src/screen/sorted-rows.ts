import type { ScreenSort } from "@fdash-app/contracts";

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const compared = (a: string | number, b: string | number) =>
  typeof a === "number" && typeof b === "number" ? a - b : COLLATOR.compare(String(a), String(b));

/** A row with those that lie below it. */
interface Branch<Row> {
  readonly rows: Row[];
  readonly by: string | number;
}

/**
 * The rows in the order of `by`. In a tree a row is sorted among those with the same parent, and takes what lies below it along.
 */
export function sortedRows<Row>(
  rows: readonly Row[],
  { descending }: Pick<ScreenSort, "descending">,
  by: (row: Row) => string | number,
  level: ((row: Row) => number) | undefined,
): readonly Row[] {
  const order = descending ? -1 : 1;

  /** Splits rows where one begins that is not below the one before, and sorts these parts, each inside first. */
  const among = (some: readonly Row[]): Row[] => {
    const branches: Branch<Row>[] = [];
    let top = 0;
    for (const row of some) {
      const last = branches.at(-1);
      const depth = level?.(row) ?? 0;
      if (last !== undefined && depth > top) last.rows.push(row);
      else {
        branches.push({ rows: [row], by: by(row) });
        top = depth;
      }
    }
    return branches
      .sort((a, b) => order * compared(a.by, b.by))
      .flatMap(({ rows: [first, ...below] }) =>
        first === undefined ? [] : below.length === 0 ? [first] : [first, ...among(below)],
      );
  };

  return among(rows);
}
