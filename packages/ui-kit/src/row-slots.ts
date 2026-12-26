import { type RefObject, useLayoutEffect, useRef } from "react";

/** Which element draws which row: a row's id with the number of its element, in the order of the page. */
export type RowSlots = ReadonlyMap<string, number>;

/**
 * Gives the elements of rows that went away to rows that come, so scrolling makes and drops few elements. A row that
 * stays keeps its element, and the element of the `held` row is given to nobody.
 *
 * An element is reused only where that moves no other one: React moves every element that stood before the last one it
 * passed. So a list scrolled up gets new elements at its start instead of moving all rows for each new one.
 */
export function slotsFor(before: RowSlots, rows: readonly string[], held: string | undefined): RowSlots {
  const stays = new Set(rows);
  const places = new Map([...before.values()].map((slot, place) => [slot, place]));
  const placeOf = (slot: number | undefined) => (slot === undefined ? undefined : places.get(slot));
  const free = [...before].filter(([id]) => !stays.has(id) && id !== held).map(([, slot]) => slot);
  // For each row the place of the next one that stays.
  const nextPlaces: number[] = [];
  let next = Number.POSITIVE_INFINITY;
  for (const id of rows.toReversed()) {
    next = placeOf(before.get(id)) ?? next;
    nextPlaces.push(next);
  }
  nextPlaces.reverse();

  const slots = new Map<string, number>();
  let unused = Math.max(-1, ...before.values()) + 1;
  let passed = -1;
  let taken = 0;
  for (const [at, id] of rows.entries()) {
    let slot = before.get(id);
    if (slot === undefined) {
      const place = placeOf(free[taken]);
      if (place !== undefined && place < Math.max(passed, nextPlaces[at] ?? 0)) {
        slot = free[taken];
        taken += 1;
      }
    }
    slot ??= unused++;
    slots.set(id, slot);
    passed = Math.max(passed, placeOf(slot) ?? -1);
  }
  return slots;
}

/** The elements of the rows drawn now, from those drawn last. */
export function useRowSlots(rows: readonly string[], held: RefObject<string | undefined>): RowSlots {
  const drawn = useRef<RowSlots>(new Map());
  const slots = slotsFor(drawn.current, rows, held.current);
  useLayoutEffect(() => {
    drawn.current = slots;
  });
  return slots;
}
