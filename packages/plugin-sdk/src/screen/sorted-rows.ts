import type { ScreenSort } from "@fdash-app/contracts";

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Up to so many changed rows are put at their new places; with more, all are sorted again. */
const MOST_MOVED = 200;

type Value = string | number;

const compared = (a: Value, b: Value) =>
  typeof a === "number" && typeof b === "number" ? a - b : COLLATOR.compare(String(a), String(b));

/** What rows were sorted by the last time, and the order that led to: the places of the rows in the author's list. */
interface Sorted {
  readonly descending: boolean;
  readonly values: readonly Value[];
  readonly levels: readonly number[] | undefined;
  readonly order: readonly number[];
}

/**
 * Sorts the rows of one table, for every drawing. Comparing texts is what takes long, so as long as the values are the same the
 * order stays, and a row with a new value is put at its place among the others.
 */
export class SortedRows {
  readonly #known = new Map<string, Sorted>();

  /**
   * The rows in the order of `by`. In a tree a row is sorted among those with the same parent, and takes what lies below it along.
   * `part`: which of the lists of the table it is.
   */
  sort<Row>(
    part: string,
    rows: readonly Row[],
    { descending }: Pick<ScreenSort, "descending">,
    by: (row: Row) => Value,
    level: ((row: Row) => number) | undefined,
  ): readonly Row[] {
    const [values, levels] = [rows.map(by), level && rows.map(level)];
    const known = this.#known.get(part);
    const order =
      (known?.descending === descending ? orderAfter(known, values, levels) : undefined) ??
      orderOf(values, levels, descending);
    this.#known.set(part, { descending, values, levels, order });
    return order.flatMap((at) => (at in rows ? [rows[at] as Row] : []));
  }

  /** Forgets the lists that are not there any more. */
  keepOnly(parts: ReadonlySet<string>): void {
    for (const part of this.#known.keys()) if (!parts.has(part)) this.#known.delete(part);
  }
}

/** Equal values keep the order of the author. */
const comparing =
  (values: readonly Value[], descending: boolean) =>
  (a: number, b: number): number =>
    (descending ? -1 : 1) * compared(values[a] ?? "", values[b] ?? "") || a - b;

/** The order from the one before; `undefined` when sorting anew is as good. */
function orderAfter(
  { values: before, levels: levelsBefore, order, descending }: Sorted,
  values: readonly Value[],
  levels: readonly number[] | undefined,
): readonly number[] | undefined {
  if (before.length !== values.length || levels?.length !== levelsBefore?.length) return undefined;
  if (levels?.some((level, at) => level !== levelsBefore?.[at])) return undefined;
  const moved: number[] = [];
  for (const [at, value] of values.entries()) if (value !== before[at]) moved.push(at);
  if (moved.length === 0) return order;
  if (levels !== undefined || moved.length > MOST_MOVED) return undefined;
  const gone = new Set(moved);
  const others = order.filter((at) => !gone.has(at));
  const compare = comparing(values, descending);
  const places = moved
    .sort(compare)
    .map((one) => ({ one, before: firstAfter(others, (other) => compare(one, other) < 0) }));
  const after: number[] = [];
  let taken = 0;
  for (const { one, before: until } of places) {
    for (; taken < until; taken += 1) after.push(others[taken] ?? 0);
    after.push(one);
  }
  for (; taken < others.length; taken += 1) after.push(others[taken] ?? 0);
  return after;
}

/** The first place for which `isAfter` holds, which then holds for all that follow. */
function firstAfter(places: readonly number[], isAfter: (place: number) => boolean): number {
  let [low, high] = [0, places.length];
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (isAfter(places[middle] ?? 0)) high = middle;
    else low = middle + 1;
  }
  return low;
}

function orderOf(
  values: readonly Value[],
  levels: readonly number[] | undefined,
  descending: boolean,
): readonly number[] {
  const compare = comparing(values, descending);
  const all = Array.from(values.keys());
  if (levels === undefined) return all.sort(compare);

  /** Splits rows where one begins that is not below the one before, and sorts these parts, each inside first. */
  const among = (some: readonly number[]): number[] => {
    /** Each a row with those that lie below it. */
    const branches: number[][] = [];
    let top = 0;
    for (const at of some) {
      const last = branches.at(-1);
      const depth = levels[at] ?? 0;
      if (last !== undefined && depth > top) last.push(at);
      else {
        branches.push([at]);
        top = depth;
      }
    }
    return branches
      .sort(([a = 0], [b = 0]) => compare(a, b))
      .flatMap(([first, ...below]) =>
        first === undefined ? [] : below.length === 0 ? [first] : [first, ...among(below)],
      );
  };
  return among(all);
}
