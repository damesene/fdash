import { RecordingLogger } from "@fdash-app/application/testing";
import { describe, expect, it } from "vitest";
import { scheduleMaintenance } from "./maintenance-schedule.ts";

function fakeTimers() {
  const callbacks = new Map<number, () => void>();
  let next = 0;
  return {
    callbacks,
    setInterval(callback: () => void) {
      next += 1;
      callbacks.set(next, callback);
      return next;
    },
    clearInterval(handle: unknown) {
      callbacks.delete(handle as number);
    },
    tick() {
      for (const callback of callbacks.values()) callback();
    },
  };
}

describe("scheduleMaintenance", () => {
  it("runs at startup and on every interval, never overlapping, until stopped", async () => {
    const timers = fakeTimers();
    let runs = 0;
    let release: () => void = () => undefined;
    const maintenance = {
      run: () => {
        runs += 1;
        return new Promise<{
          expiredPlans: number;
          prunedJobs: number;
          expiredDrafts: number;
          stalledUploads: number;
          unclaimedDownloads: number;
        }>((resolve) => {
          release = () =>
            resolve({
              expiredPlans: 0,
              prunedJobs: 0,
              expiredDrafts: 0,
              stalledUploads: 0,
              unclaimedDownloads: 0,
            });
        });
      },
    };
    const schedule = scheduleMaintenance(maintenance, {
      timers,
      intervalMs: 1000,
      logger: new RecordingLogger(),
    });
    expect(runs).toBe(1);
    timers.tick();
    expect(runs).toBe(1);
    release();
    await schedule.firstRun;
    timers.tick();
    expect(runs).toBe(2);
    release();
    schedule.stop();
    expect(timers.callbacks.size).toBe(0);
  });

  it("logs a failed run and keeps the schedule", async () => {
    const timers = fakeTimers();
    const logger = new RecordingLogger();
    let runs = 0;
    const schedule = scheduleMaintenance(
      {
        run: async () => {
          runs += 1;
          throw new Error("disk gone");
        },
      },
      { timers, intervalMs: 1000, logger },
    );
    await schedule.firstRun;
    timers.tick();
    expect(runs).toBe(2);
    expect(logger.records.some((entry) => entry.message === "Maintenance failed")).toBe(true);
    schedule.stop();
  });
});
