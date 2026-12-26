import { describe, expect, it } from "vitest";
import { sortedRows } from "./sorted-rows.ts";

const row = (name: string, level = 0) => ({ name, level });
const names = (rows: readonly { name: string }[]) => rows.map(({ name }) => name);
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
});
