/**
 * When a plugin host is started afresh because of its memory (ADR-0034 follow-up d): after its
 * calls, a host whose resident set is above the limit is recycled between calls, never during one;
 * a WebAssembly codec's linear memory never shrinks, and a plugin that leaks would otherwise grow
 * until the machine runs out. Recycling is not a failure. A host that keeps exceeding (this many
 * recycles within the crash policy's window) is reported once per streak. Pure: the coordinator
 * keeps the history.
 */

/** Recycles within the window that make a host one that keeps exceeding its limit. */
const REPEATED_RECYCLES = 3;

export interface RecycleVerdict {
  /** Recycle times within the window, this one included; emptied once reported. */
  readonly history: readonly number[];
  /** How many recycles the window held when this one made the streak to report (else 0). */
  readonly reportCount: number;
}

export function recordRecycle(history: readonly number[], now: number, windowMs: number): RecycleVerdict {
  const recent = [...history.filter((at) => now - at < windowMs), now];
  if (recent.length < REPEATED_RECYCLES) return { history: recent, reportCount: 0 };
  // Reported: the next report needs a new streak.
  return { history: [], reportCount: recent.length };
}

/** Whether a reading is above the limit (no limit or no reading: never). */
export function exceedsLimit(bytes: number | undefined, limit: number | undefined): boolean {
  return bytes !== undefined && limit !== undefined && bytes > limit;
}
