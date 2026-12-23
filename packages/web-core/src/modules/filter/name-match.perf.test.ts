import { describe, expect, it } from "vitest";
import { nameFilter } from "./name-match.ts";

/**
 * A timing test (serial perf run, docs/testing.md "Timing tests"): one keystroke of type to filter
 * tests every row of the listing, so the filter over 100,000 names is held to a multiple of the
 * least it can cost, a lower-cased substring test of each name, measured in the same run (m6-plan
 * item 12, docs/progress/m6-performance.md).
 */
const MAX_FILTER_SLOWDOWN = 20;
const COUNT = 100_000;
/** Filters per timing, so a timing is long enough for a millisecond clock. */
const REPEAT = 10;

/** Median of `runs` timings of `repeat` calls of `task`, in milliseconds (web-core has no `performance`). */
function medianMs(runs: number, task: () => void, repeat = 1): number {
  const timings: number[] = [];
  for (let run = 0; run < runs; run += 1) {
    const started = Date.now();
    for (let call = 0; call < repeat; call += 1) task();
    timings.push(Date.now() - started);
  }
  return [...timings].sort((a, b) => a - b)[Math.floor(runs / 2)] ?? Number.POSITIVE_INFINITY;
}

describe("type to filter over 100,000 names", () => {
  const names = Array.from({ length: COUNT }, (_, index) => `Holiday_photo${index} of myFolder.jpg`);

  it.each(["photo9", "ho my"])(
    `filters by %j within ${MAX_FILTER_SLOWDOWN}x of a substring test`,
    (query) => {
      let found = 0;
      const bare = medianMs(
        5,
        () => {
          found = names.filter((name) => name.toLowerCase().includes("photo9")).length;
        },
        REPEAT,
      );
      expect(found).toBeGreaterThan(0);
      const matches = nameFilter(query);
      if (matches === undefined) throw new Error("A non-blank query has a filter");
      const filter = medianMs(
        5,
        () => {
          found = names.filter(matches).length;
        },
        REPEAT,
      );
      expect(found).toBeGreaterThan(0);
      expect(filter, `filter ${filter} ms, substring test ${bare} ms (${REPEAT} runs each)`).toBeLessThan(
        MAX_FILTER_SLOWDOWN * bare,
      );
    },
  );
});
