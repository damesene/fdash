import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { SortedRows } from "./sorted-rows.ts";

const row = (name: string, level = 0) => ({ name, level });
const names = (rows: readonly { name: string }[]) => rows.map(({ name }) => name);
const sortedRows = <Row>(
  rows: readonly Row[],
  how: { descending: boolean },
  by: (row: Row) => string | number,
  level: ((row: Row) => number) | undefined,
) => new SortedRows().sort("", rows, how, by, level);
const by = ({ name }: { name: string }) => name;

describe("sortedRows", () => {
  it("takes along what lies below a row of a tree", () => {
    const rows = [row("b"), row("y", 1), row("2", 2), row("1", 2), row("x", 1), row("a"), row("c", 1)];
    expect(names(sortedRows(rows, { descending: false }, by, ({ level }) => level))).toEqual([
      "a",
      "c",
      "b",
      "x",
      "y",
      "1",
      "2",
    ]);
  });

  it("sorts numbers in names by their value, and leaves equal rows in their order", () => {
    const rows = [row("10"), row("9"), row("9")];
    const sorted = sortedRows(rows, { descending: false }, by, undefined);
    expect(sorted).toEqual([rows[1], rows[2], rows[0]]);
    expect(sorted[0]).toBe(rows[1]);
  });

  it("gives the same order as sorting anew, whatever changed since the last time", async () => {
    const some = fc.array(
      fc.record({ name: fc.constantFrom("a", "b", "B", "C", "2", "3", "10"), level: fc.nat(2) }),
      {
        minLength: 1,
        maxLength: 12,
      },
    );
    const steps = fc.array(
      fc.record({
        at: fc.nat(11),
        name: fc.constantFrom("a", "b", "B", "C", "2", "3", "10"),
        descending: fc.boolean(),
        isGone: fc.boolean(),
      }),
    );
    await fc.assert(
      fc.property(some, steps, fc.boolean(), (rows, changes, isTree) => {
        const sorter = new SortedRows();
        const level = isTree ? (one: { level: number; name: string }) => one.level : undefined;
        for (const { at, name, descending, isGone } of changes) {
          if (isGone) rows.splice(at, 1);
          const one = rows[at];
          if (one !== undefined) one.name = name;
          const sorted = sorter.sort("", rows, { descending }, by, level);
          expect(sorted).toEqual(sortedRows(rows, { descending }, by, level));
        }
      }),
    );
  });

  it("compares nothing again while the values are the same, and little when one is another", () => {
    const rows = Array.from({ length: 5_000 }, (_, at) => row(`${(at * 7) % 5_000}`));
    const compare = vi.spyOn(Intl.Collator.prototype, "compare", "get");
    const count = vi.fn((a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }));
    compare.mockReturnValue(count);
    const sorter = new SortedRows();
    sorter.sort("", rows, { descending: false }, by, undefined);
    count.mockClear();
    sorter.sort("", rows, { descending: false }, by, undefined);
    expect(count).not.toHaveBeenCalled();
    (rows[5] as { name: string }).name = "123";
    sorter.sort("", rows, { descending: false }, by, undefined);
    expect(count.mock.calls.length).toBeLessThan(20);
    compare.mockRestore();
  });
});
