import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  cancelRestart,
  holdsNewJobs,
  IDLE_RESTART,
  onRunningJobsChanged,
  type RestartMode,
  type RestartState,
  requestRestart,
} from "./restart.ts";

const value = <T>(result: { ok: true; value: T } | { ok: false }): T => {
  if (!result.ok) throw new Error("expected ok");
  return result.value;
};

describe("restart state", () => {
  it("restarts at once in mode now, cancelling running jobs is the coordinator's job", () => {
    expect(value(requestRestart(IDLE_RESTART, "now", { now: 5, runningJobs: 3 }))).toEqual({
      status: "restarting",
      mode: "now",
      requestedAt: 5,
    });
  });

  it("schedules afterJobs while jobs run, holds new jobs and restarts when the last one ends", () => {
    const scheduled = value(requestRestart(IDLE_RESTART, "afterJobs", { now: 5, runningJobs: 2 }));
    expect(scheduled.status).toBe("scheduled");
    expect(holdsNewJobs(scheduled)).toBe(true);
    expect(onRunningJobsChanged(scheduled, 1)).toBe(scheduled);
    expect(onRunningJobsChanged(scheduled, 0)).toEqual({
      status: "restarting",
      mode: "afterJobs",
      requestedAt: 5,
    });
  });

  it("restarts at once in afterJobs mode when nothing runs", () => {
    expect(value(requestRestart(IDLE_RESTART, "afterJobs", { now: 1, runningJobs: 0 })).status).toBe(
      "restarting",
    );
  });

  it("can cancel a scheduled restart, which releases queued jobs, but not one in progress", () => {
    const scheduled = value(requestRestart(IDLE_RESTART, "afterJobs", { now: 1, runningJobs: 1 }));
    const cancelled = value(cancelRestart(scheduled));
    expect(cancelled).toEqual(IDLE_RESTART);
    expect(holdsNewJobs(cancelled)).toBe(false);
    const restarting = value(requestRestart(IDLE_RESTART, "now", { now: 1, runningJobs: 0 }));
    expect(cancelRestart(restarting).ok).toBe(false);
    expect(requestRestart(restarting, "now", { now: 2, runningJobs: 0 }).ok).toBe(false);
  });

  it("escalates a scheduled restart to now", () => {
    const scheduled = value(requestRestart(IDLE_RESTART, "afterJobs", { now: 1, runningJobs: 1 }));
    expect(value(requestRestart(scheduled, "now", { now: 2, runningJobs: 1 })).status).toBe("restarting");
  });

  it("never leaves restarting, and holds jobs in every non-idle state", async () => {
    type Step =
      | { kind: "request"; mode: RestartMode; running: number }
      | { kind: "cancel" }
      | { kind: "jobs"; running: number };
    const step: fc.Arbitrary<Step> = fc.oneof(
      fc.record({
        kind: fc.constant("request" as const),
        mode: fc.constantFrom<RestartMode>("now", "afterJobs"),
        running: fc.nat(3),
      }),
      fc.constant({ kind: "cancel" as const }),
      fc.record({ kind: fc.constant("jobs" as const), running: fc.nat(3) }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 30 }), async (steps) => {
        let state: RestartState = IDLE_RESTART;
        let wasRestarting = false;
        for (const s of steps) {
          if (s.kind === "request") {
            const next = requestRestart(state, s.mode, { now: 1, runningJobs: s.running });
            if (next.ok) state = next.value;
          } else if (s.kind === "cancel") {
            const next = cancelRestart(state);
            if (next.ok) state = next.value;
          } else {
            state = onRunningJobsChanged(state, s.running);
          }
          if (wasRestarting) expect(state.status).toBe("restarting");
          wasRestarting ||= state.status === "restarting";
          expect(holdsNewJobs(state)).toBe(state.status !== "idle");
        }
        await Promise.resolve();
      }),
    );
  });
});
