import { describe, expect, it } from "vitest";
import { type RowSlots, slotsFor } from "./row-slots.ts";

const NONE: RowSlots = new Map();
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, at) => `${from + at}`);
const slotsOf = (slots: RowSlots) => [...slots.values()];

/** How many elements that stay React has to move. */
function moves(before: RowSlots, after: RowSlots): number {
  const places = new Map(slotsOf(before).map((slot, place) => [slot, place]));
  let [passed, moved] = [-1, 0];
  for (const [id, slot] of after) {
    const place = places.get(slot);
    if (place === undefined) continue;
    if (place < passed && before.get(id) === slot) moved += 1;
    passed = Math.max(passed, place);
  }
  return moved;
}

const newOnes = (before: RowSlots, after: RowSlots) => {
  const known = new Set(slotsOf(before));
  return slotsOf(after).filter((slot) => !known.has(slot)).length;
};

describe("the elements of rows", () => {
  it("go to the rows that come when a list scrolls down or jumps; those that stay keep theirs", () => {
    const before = slotsFor(NONE, range(0, 10), undefined);
    const down = slotsFor(before, range(3, 13), undefined);
    for (const id of range(3, 10)) expect(down.get(id)).toBe(before.get(id));
    expect([newOnes(before, down), moves(before, down)]).toEqual([0, 0]);
    for (const jump of [range(500, 510), range(100, 110)]) {
      const after = slotsFor(down, jump, undefined);
      expect([newOnes(down, after), moves(down, after)]).toEqual([0, 0]);
      // In the order of the page, so nothing moves at all.
      expect(slotsOf(after)).toEqual(slotsOf(down));
    }
  });

  it("are new at the start of a list that scrolls up, where one used again would move all others", () => {
    const before = slotsFor(NONE, range(20, 30), undefined);
    const up = slotsFor(before, range(17, 27), undefined);
    expect([newOnes(before, up), moves(before, up)]).toEqual([3, 0]);
  });

  it("are used again beside a cursor's row that stays, above the view or below it", () => {
    for (const [first, second] of [
      [
        ["0", ...range(20, 30)],
        ["0", ...range(23, 33)],
      ],
      [
        [...range(20, 30), "99"],
        [...range(23, 33), "99"],
      ],
    ] as const) {
      const before = slotsFor(NONE, first, undefined);
      const after = slotsFor(before, second, undefined);
      expect([newOnes(before, after), moves(before, after)]).toEqual([0, 0]);
      for (const id of ["0", "99"]) expect(after.get(id)).toBe(before.get(id));
    }
  });

  it("stay with their rows when others come between or the order changes", () => {
    const before = slotsFor(NONE, range(0, 10), undefined);
    for (const rows of [["new", ...range(0, 9)], range(0, 10).reverse()]) {
      const after = slotsFor(before, rows, undefined);
      for (const id of range(0, 9)) expect(after.get(id)).toBe(before.get(id));
      expect(new Set(slotsOf(after)).size).toBe(rows.length);
    }
  });

  it("are never given away while their row is held", () => {
    const before = slotsFor(NONE, range(0, 10), "4");
    const after = slotsFor(before, range(500, 510), "4");
    expect(slotsOf(after)).not.toContain(before.get("4"));
    expect(newOnes(before, after)).toBe(1);
  });

  it("belong to one row each, however a list is scrolled", () => {
    let slots = NONE;
    let [seed, first] = [7, 0];
    for (let step = 0; step < 500; step += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      first = Math.max(0, first + (seed % 41) - 20 + (seed % 17 === 0 ? 300 : 0));
      const rows = range(first, first + 10 + (seed % 5));
      slots = slotsFor(slots, rows, `${first - 1}`);
      expect([...slots.keys()]).toEqual(rows);
      expect(new Set(slotsOf(slots)).size).toBe(rows.length);
    }
  });
});
