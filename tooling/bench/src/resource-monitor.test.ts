import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResourceMonitor } from "./resource-monitor.ts";

describe("the pause between two samples", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("goes away on demand, so that a process of a few milliseconds is met", async () => {
    let samples = 0;
    const monitor = new ResourceMonitor({
      rootPid: 1,
      snapshot: async () => {
        samples += 1;
        return { processes: [], totalCpuMs: 0 };
      },
    });
    await monitor.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(samples).toBe(3);

    monitor.sampleWithoutPause();
    await vi.advanceTimersByTimeAsync(150);
    // The pause that had begun ends first (100 ms), then one sample follows the other.
    expect(samples).toBeGreaterThan(40);

    const stopped = monitor.stop(0);
    await vi.advanceTimersByTimeAsync(10);
    await stopped;
  });
});
