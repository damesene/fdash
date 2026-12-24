import type { BigIntStats } from "node:fs";

const NS_PER_MS = 1_000_000n;

/**
 * The modification time of an item in whole milliseconds, rounded down also before 1970: the only way
 * from stats to `mtimeMs`. As a floating point number the time is rounded to a quarter of a
 * microsecond, so one just below a millisecond would read as that millisecond, and an item would
 * seem changed depending on how it was looked at.
 */
export function mtimeMsOf({ mtimeNs }: Pick<BigIntStats, "mtimeNs">): number {
  const ms = mtimeNs / NS_PER_MS;
  return Number(mtimeNs % NS_PER_MS < 0n ? ms - 1n : ms);
}

/**
 * A time for Node's `utimes`, which reads back as `ms` with {@link mtimeMsOf}. Seconds as a floating
 * point number often lie just below the millisecond, so a microsecond is added. As text, because Node
 * takes a negative number for the current time.
 */
export function utimesTime(ms: number): string {
  return String((ms % 1000 === 0 ? ms : ms + 0.001) / 1000);
}
