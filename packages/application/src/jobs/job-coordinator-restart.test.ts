import {
  createPlan,
  createPlanJob,
  type Job,
  type JobId,
  OWNER_USER_ID,
  type PlanId,
  parseEntryName,
  parseRootId,
  stepRef,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath } from "../testing/test-path.ts";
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

function setup(jobs = new InMemoryJobRepository()) {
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
    const { coordinator, jobs, pool, status } = setup();
    const running = copyJob("media");
    unwrap(await coordinator.submit(running));
    const worker = pool.workerFor(running.id);
    const leftFiles = [testPath("/media/out/.fdash-partial-x-1")];
    if (worker !== undefined) {
      worker.lastEvents = [
        {
          type: "stepsDone",
          steps: [{ seq: 1, operationIndex: 0, ref: stepRef(0, []), status: "done", bytes: 1 }],
        },
        { type: "result", status: "cancelled" },
        { type: "exited", reason: "completed", exitCode: 0, signal: null, leftFiles },
      ];
    }
    await coordinator.interruptRunning();
    expect(worker?.stopped).toBe(true);
    // Its last answer does not make it a cancelled job, and its last steps are kept for the resume.
    expect(await status(running.id)).toBe("interrupted");
    expect(unwrap(await jobs.recordedSteps(running.id, { limit: 10 })).steps).toEqual([
      { ref: "0:", status: "done" },
    ]);
    // The next start removes the temporary files the worker could not.
    expect(unwrap(await jobs.leftFiles())).toEqual([{ jobId: running.id, files: leftFiles }]);
    expect(coordinator.runningJobs()).toBe(0);
  });

  it("leaves a job whose worker cannot be ended to the next start, and goes on", async () => {
    const { coordinator, pool, status, jobs } = setup();
    const stuck = copyJob("media");
    unwrap(await coordinator.submit(stuck));
    const worker = pool.workerFor(stuck.id);
    const intent = { source: { kind: "file", size: 1, mtimeMs: 1 }, lookalike: true, copied: true } as const;
    const [source, target] = [testPath("/media/a"), testPath("/media/b")];
    const step = { operationIndex: 0, ref: stepRef(0, []), source, target, intent };
    if (worker !== undefined) {
      worker.stuck = true;
      worker.lastEvents = [{ type: "stepsIntended", batch: 3, steps: [step] }];
    }
    await coordinator.interruptRunning();
    expect(coordinator.runningJobs()).toBe(0);
    // What it still said is stored and answered as for any other.
    expect(worker?.recordedBatches).toEqual([3]);
    const { steps } = unwrap(await jobs.recordedSteps(stuck.id, { limit: 10 }));
    expect(steps).toMatchObject([{ ref: "0:", status: "started", intent }]);
    // Not settled: the next start looks for the worker of a job that was running.
    expect(await status(stuck.id)).toBe("running");
    const next = setup(jobs);
    await next.coordinator.start();
    expect(next.pool.orphanCleanups.flat().map((job) => job.id)).toEqual([stuck.id]);
    expect(await status(stuck.id)).toBe("interrupted");
  });

  it("stores what a stopping worker still records, in order, and answers it", async () => {
    const { coordinator, jobs, pool } = setup();
    const running = copyJob("media");
    unwrap(await coordinator.submit(running));
    const worker = pool.workerFor(running.id);
    const step = (index: number) => ({
      operationIndex: index,
      ref: stepRef(index, []),
      source: testPath(`/media/a${index}`),
      target: testPath(`/media/b${index}`),
    });
    const intent = { source: { kind: "file", size: 1, mtimeMs: 1 }, lookalike: true, copied: true } as const;
    if (worker !== undefined) {
      worker.lastEvents = [
        { type: "stepsDone", steps: [{ seq: 1, ...step(0), status: "done", bytes: 1 }] },
        { type: "stepsIntended", batch: 7, steps: [1, 2].map((index) => ({ ...step(index), intent })) },
        { type: "stepsDone", steps: [{ seq: 2, ...step(1), status: "done", bytes: 1 }] },
      ];
    }
    await coordinator.interruptRunning();
    expect(worker?.recordedBatches).toEqual([7]);
    expect(unwrap(await jobs.recordedSteps(running.id, { limit: 10 })).steps).toMatchObject([
      { ref: "0:", status: "done" },
      { ref: "1:", status: "done" },
      { ref: "2:", status: "started", intent },
    ]);
  });

  it("remembers the files left by a worker that ended just before the restart", async () => {
    const { coordinator, jobs, pool, status } = setup();
    const running = copyJob("media");
    unwrap(await coordinator.submit(running));
    const leftFiles = [testPath("/media/out/.fdash-partial-x-1")];
    const interrupted = coordinator.interruptRunning();
    pool
      .workerFor(running.id)
      ?.emit({ type: "exited", reason: "crashed", exitCode: 1, signal: null, leftFiles });
    await interrupted;
    await coordinator.idle();
    expect(await status(running.id)).toBe("interrupted");
    expect(unwrap(await jobs.leftFiles())).toEqual([{ jobId: running.id, files: leftFiles }]);
  });
});
