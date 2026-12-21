import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_CRASH_POLICY, recordFailure } from "./crash-policy.ts";

const MINUTE = 60_000;

describe("crash policy (brief 8.10)", () => {
  it("backs off 1 s, 5 s, then disables at the third failure within 10 minutes", () => {
    const first = recordFailure([], 0, DEFAULT_CRASH_POLICY);
    expect(first).toEqual({ history: [0], retryAt: 1_000, disable: false });
    const second = recordFailure(first.history, MINUTE, DEFAULT_CRASH_POLICY);
    expect(second).toEqual({ history: [0, MINUTE], retryAt: MINUTE + 5_000, disable: false });
    const third = recordFailure(second.history, 2 * MINUTE, DEFAULT_CRASH_POLICY);
    expect(third.disable).toBe(true);
    expect(third.retryAt).toBe(2 * MINUTE + 30_000);
  });

  it("forgets failures older than the window", () => {
    const verdict = recordFailure([0, MINUTE], 10.5 * MINUTE, DEFAULT_CRASH_POLICY);
    expect(verdict).toEqual({
      history: [MINUTE, 10.5 * MINUTE],
      retryAt: 10.5 * MINUTE + 5_000,
      disable: false,
    });
  });

  it("never waits longer than the last backoff step and disables exactly from the limit on", async () => {
    await fc.assert(
      fc.property(fc.array(fc.nat(10 * MINUTE), { maxLength: 8 }), (times) => {
        const sorted = [...times].sort((a, b) => a - b);
        let history: readonly number[] = [];
        for (const now of sorted) {
          const verdict = recordFailure(history, now, DEFAULT_CRASH_POLICY);
          if (verdict.retryAt - now > 30_000) return false;
          if (verdict.disable !== verdict.history.length >= 3) return false;
          history = verdict.history;
        }
        return true;
      }),
    );
  });
});
