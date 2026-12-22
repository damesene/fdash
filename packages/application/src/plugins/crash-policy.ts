/**
 * When a crashed plugin host may start again and when the plugin is disabled (brief 8.10): two
 * restarts, after 1 s and 5 s; the third failure within 10 minutes disables it (OQ-14 A). A failure
 * is a crash, a protocol error, or a call that hung until its timeout. Pure: the coordinator keeps
 * the history.
 */
export interface CrashPolicy {
  /** Delay before the n-th failure in the window may restart (the last entry repeats). */
  readonly backoffMs: readonly number[];
  readonly windowMs: number;
  /** Failures within the window that disable the plugin. */
  readonly maxFailures: number;
}

export const DEFAULT_CRASH_POLICY: CrashPolicy = {
  backoffMs: [1_000, 5_000],
  windowMs: 10 * 60_000,
  maxFailures: 3,
};

export interface CrashVerdict {
  /** Failure times within the window, this one included. */
  readonly history: readonly number[];
  /** The host must not start before this time. */
  readonly retryAt: number;
  /** The plugin must be disabled. */
  readonly disable: boolean;
}

export function recordFailure(history: readonly number[], now: number, policy: CrashPolicy): CrashVerdict {
  const recent = [...history.filter((at) => now - at < policy.windowMs), now];
  const delay = policy.backoffMs[Math.min(recent.length, policy.backoffMs.length) - 1] ?? 0;
  return { history: recent, retryAt: now + delay, disable: recent.length >= policy.maxFailures };
}
