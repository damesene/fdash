/** MS-DOS date and time fields, read and written as UTC (zip stores no time zone). */
export interface DosDateTime {
  readonly time: number;
  readonly date: number;
}

export function dosToMs(time: number, date: number): number {
  return Date.UTC(
    1980 + (date >> 9),
    ((date >> 5) & 0x0f) - 1,
    date & 0x1f,
    time >> 11,
    (time >> 5) & 0x3f,
    (time & 0x1f) * 2,
  );
}

/** Clamped to the DOS range 1980-01-01 to 2107-12-31; seconds are rounded down to even. */
export function msToDos(ms: number): DosDateTime {
  const min = Date.UTC(1980, 0, 1);
  const max = Date.UTC(2107, 11, 31, 23, 59, 58);
  const at = new Date(Number.isFinite(ms) ? Math.min(Math.max(ms, min), max) : min);
  return {
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
    date: ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
  };
}
