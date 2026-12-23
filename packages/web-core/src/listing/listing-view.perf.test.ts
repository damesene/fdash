import type { EntryDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { entryRows, nameCollator, viewEntries } from "./listing-view.ts";

/**
 * A timing test (serial perf run, docs/testing.md "Timing tests"): the view of a 100,000-entry
 * folder, sorted by name and by extension, against the least such a sort costs, a plain sort of
 * the names with the same collator, measured in the same run (m6-plan item 12,
 * docs/progress/m6-performance.md).
 */
const MAX_SORT_SLOWDOWN = 3;
const COUNT = 100_000;
const EXTENSIONS = ["txt", "jpg", "mkv", "pdf", "zip", "md", "ts", "png", "mp3", "json"];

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

describe("listing view of 100,000 entries", () => {
  const entries: EntryDto[] = Array.from({ length: COUNT }, (_, index) => {
    const name = `Holiday photo ${(index * 7919) % COUNT}.${EXTENSIONS[index % EXTENSIONS.length]}`;
    return {
      path: { rootId: "media", segments: ["big", name] },
      displayName: name,
      kind: index % 20 === 0 ? "directory" : "file",
      size: index,
      mtimeMs: index,
      isHidden: false,
    };
  });
  const collator = nameCollator("en");
  const rows = entryRows(entries);

  it.each(["name", "ext"] as const)(
    `sorts by %s within ${MAX_SORT_SLOWDOWN}x of a plain sort of the names`,
    (key) => {
      const names = entries.map((entry) => entry.displayName);
      const bare = medianMs(3, () => void [...names].sort((a, b) => collator.compare(a, b)));
      let sorted: readonly unknown[] = [];
      const view = medianMs(3, () => {
        sorted = viewEntries(rows, { showHidden: false, collator, sort: { key, dir: "asc" } });
      });
      expect(sorted).toHaveLength(COUNT);
      expect(view, `view ${view} ms, plain sort ${bare} ms`).toBeLessThan(MAX_SORT_SLOWDOWN * bare);
    },
  );
});
