import { describe, expect, it } from "vitest";
import type { RestartJobs } from "./restart-coordinator.ts";
import { RestartCoordinator } from "./restart-coordinator.ts";
import { FakeClock } from "./testing/fake-clock.ts";
import { RecordingEventPublisher } from "./testing/recording-event-publisher.ts";
import { RecordingLogger } from "./testing/recording-logger.ts";

class FakeRestartJobs implements RestartJobs {
  running = 0;
  held: boolean[] = [];
  interrupted = 0;
  #listener: (count: number) => void = () => undefined;

  async holdQueued(held: boolean): Promise<void> {
    this.held.push(held);
  }

  async interruptRunning(): Promise<void> {
    this.interrupted += 1;
    this.finish(0);
  }

  runningJobs(): number {
    return this.running;
  }

  onRunningJobsChanged(listener: (count: number) => void): void {
    this.#listener = listener;
  }

  finish(count: number): void {
    this.running = count;
    this.#listener(count);
  }
}

function setup(running = 0) {
  const jobs = new FakeRestartJobs();
  jobs.running = running;
  const events = new RecordingEventPublisher();
  const restarts: number[] = [];
  const coordinator = new RestartCoordinator({
    jobs,
    lifecycle: { startId: "start-1", restart: async () => void restarts.push(1) },
    events,
    clock: new FakeClock(100),
    logger: new RecordingLogger(),
    pendingChanges: () => true,
  });
  return { jobs, events, restarts, coordinator };
}

describe("RestartCoordinator", () => {
  it("reports the idle state with the pending changes, running jobs and start id", () => {
    const { coordinator } = setup(2);
    expect(coordinator.view()).toEqual({
      status: "idle",
      pendingChanges: true,
      runningJobs: 2,
      startId: "start-1",
    });
  });

  it("restarts now: holds queued jobs, interrupts running ones, then restarts", async () => {
    const { coordinator, jobs, restarts, events } = setup(2);
    const view = await coordinator.request("now");
    expect(view.ok && view.value.status).toBe("restarting");
    await coordinator.settled();
    expect(jobs.held).toEqual([true]);
    expect(jobs.interrupted).toBe(1);
    expect(restarts).toEqual([1]);
    expect(events.ofType("system.restart").map((event) => event.state.status)).toContain("restarting");
  });

  it("waits for running jobs after jobs finish, announces their count, and restarts at zero", async () => {
    const { coordinator, jobs, restarts, events } = setup(2);
    const scheduled = await coordinator.request("afterJobs");
    expect(scheduled.ok && scheduled.value).toMatchObject({
      status: "scheduled",
      mode: "afterJobs",
      requestedAt: 100,
    });
    expect(jobs.held).toEqual([true]);
    jobs.finish(1);
    expect(events.ofType("system.restart").at(-1)?.state.runningJobs).toBe(1);
    expect(restarts).toEqual([]);
    jobs.finish(0);
    await coordinator.settled();
    expect(restarts).toEqual([1]);
    expect(jobs.interrupted).toBe(0);
  });

  it("cancels a scheduled restart and releases the queued jobs, but not one in progress", async () => {
    const { coordinator, jobs, restarts } = setup(1);
    await coordinator.request("afterJobs");
    const cancelled = await coordinator.cancel();
    expect(cancelled.ok && cancelled.value.status).toBe("idle");
    expect(jobs.held).toEqual([true, false]);
    jobs.finish(0);
    await coordinator.settled();
    expect(restarts).toEqual([]);
    await coordinator.request("now");
    const late = await coordinator.cancel();
    expect(late.ok ? undefined : late.error.code).toBe("CONFLICT");
    const twice = await coordinator.request("now");
    expect(twice.ok ? undefined : twice.error.code).toBe("CONFLICT");
  });
});
