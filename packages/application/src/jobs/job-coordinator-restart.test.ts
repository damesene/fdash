import {
  createPlan,
  createPlanJob,
  type Job,
  type JobId,
  OWNER_USER_ID,
  type PlanId,
  parseEntryName,
  parseRootId,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { JobCoordinator } from "./job-coordinator.ts";

let nextId = 0;
function copyJob(root: string): Job {
  nextId += 1;
  const at = (name: string) =>
    VfsPath.fromSegments(unwrap(parseRootId(root)), [unwrap(parseEntryName(name))]);
  return createPlanJob({
    id: `restart-job-${nextId}` as JobId,
    ownerId: OWNER_USER_ID,
    plan: createPlan({
      id: `restart-plan-${nextId}` as PlanId,
      title: "Copy",
      origin: { kind: "core" },
      // Large enough for the normal lane, so the limit of one job applies.
      operations: Array.from({ length: 40 }, (_, index) => ({
        type: "copy" as const,
        from: at(`a${index}`),
        to: at(`b${index}`),
      })),
      conflictPolicy: "ask",
    }),
    now: 0,
  });
}

function setup() {
  const jobs = new InMemoryJobRepository();
  const pool = new FakeWorkerPool();
  const events = new RecordingEventPublisher();
  const coordinator = new JobCoordinator({
    jobs,
    pool,
    events,
    clock: new FakeClock(),
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 1, maxConcurrentPerRoot: 1, fastLaneSlots: 0 },
  });
  const counts: number[] = [];
  coordinator.onRunningJobsChanged((count) => counts.push(count));
  const status = async (id: JobId) => unwrap(await jobs.get(id)).status;
  return { jobs, pool, events, coordinator, counts, status };
}

const exit = { type: "exited", reason: "completed", exitCode: 0, signal: null } as const;

describe("JobCoordinator during a restart (brief 8.4)", () => {
  it("holds queued jobs, marks them for clients, and starts them when the hold ends", async () => {
    const { coordinator, events, pool, status, counts } = setup();
    const running = copyJob("media");
    const waiting = copyJob("media");
    unwrap(await coordinator.submit(running));
    await coordinator.holdQueued(true);
    unwrap(await coordinator.submit(waiting));
    expect(coordinator.live(waiting.id)?.holdReason).toBe("restart");
    const held = events.ofType("job.updated").filter((event) => event.job.id === waiting.id);
    expect(held.at(-1)?.holdReason).toBe("restart");
    pool.workerFor(running.id)?.emit({ type: "result", status: "succeeded" });
    pool.workerFor(running.id)?.emit(exit);
    await coordinator.idle();
    // The slot is free, but the hold keeps the next job queued.
    expect(await status(waiting.id)).toBe("queued");
    expect(coordinator.runningJobs()).toBe(0);
    expect(counts).toEqual([1, 0]);
    await coordinator.holdQueued(false);
    expect(await status(waiting.id)).toBe("running");
    expect(coordinator.live(waiting.id)?.holdReason).toBeUndefined();
  });

  it("interrupts running jobs, so they resume after the restart", async () => {
    const { coordinator, pool, status } = setup();
    const running = copyJob("media");
    unwrap(await coordinator.submit(running));
    await coordinator.interruptRunning();
    expect(pool.workerFor(running.id)?.killed).toBe(true);
    expect(await status(running.id)).toBe("interrupted");
    expect(coordinator.runningJobs()).toBe(0);
  });
});
