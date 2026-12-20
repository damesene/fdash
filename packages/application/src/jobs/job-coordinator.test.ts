import {
  createPlan,
  createPlanJob,
  domainError,
  type Job,
  type JobId,
  type Operation,
  OWNER_USER_ID,
  type PlanId,
  parseEntryName,
  parseRootId,
  stepRef,
  unwrap,
  VfsPath,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { JobCoordinator, laneOf } from "./job-coordinator.ts";

const path = (root: string, ...names: string[]) =>
  VfsPath.fromSegments(
    unwrap(parseRootId(root)),
    names.map((name) => unwrap(parseEntryName(name))),
  );

let nextId = 0;
function job(operations: readonly Operation[], createdAt = 0): Job {
  nextId += 1;
  return createPlanJob({
    id: `job-${String(nextId).padStart(4, "0")}` as JobId,
    ownerId: OWNER_USER_ID,
    plan: createPlan({
      id: `plan-${nextId}` as PlanId,
      title: "Test",
      origin: { kind: "core" },
      operations,
      conflictPolicy: "ask",
    }),
    now: createdAt,
  });
}

const copy = (root = "media", target = root): Operation => ({
  type: "copy",
  from: path(root, "a"),
  to: path(target, "b"),
});
const mkdir = (root = "media"): Operation => ({ type: "mkdir", path: path(root, "new") });

function setup(limits = { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 }) {
  const jobs = new InMemoryJobRepository();
  const pool = new FakeWorkerPool();
  const events = new RecordingEventPublisher();
  const clock = new FakeClock();
  const coordinator = new JobCoordinator({
    jobs,
    pool,
    events,
    clock,
    logger: new RecordingLogger(),
    limits,
  });
  const status = async (id: JobId) => unwrap(await jobs.get(id)).status;
  const submit = async (...queued: Job[]) => {
    for (const item of queued) {
      unwrap(await jobs.save(item));
      unwrap(await coordinator.submit(item));
    }
  };
  return { jobs, pool, events, clock, coordinator, status, submit };
}

const succeed = { type: "result", status: "succeeded" } as const;
const exit = { type: "exited", reason: "completed", exitCode: 0, signal: null } as const;

describe("JobCoordinator", () => {
  it("runs a job, records steps and finishes it with the worker's result", async () => {
    const { pool, coordinator, status, jobs, events, submit } = setup();
    const copying = job([copy()]);
    await submit(copying);
    expect(await status(copying.id)).toBe("running");
    const worker = pool.workerFor(copying.id);
    worker?.emit({ type: "progress", progress: { phase: "working", bytesDone: 5, itemsDone: 1 } });
    worker?.emit({
      type: "stepsDone",
      steps: [{ seq: 1, operationIndex: 0, ref: stepRef(0, []), status: "done", bytes: 5 }],
    });
    worker?.emit(succeed);
    worker?.emit(exit);
    await coordinator.idle();
    expect(await status(copying.id)).toBe("succeeded");
    expect(unwrap(await jobs.completedStepRefs(copying.id)).size).toBe(1);
    expect(events.ofType("job.progress")).toHaveLength(1);
    expect(events.ofType("job.updated").map((event) => event.job.status)).toEqual(["running", "succeeded"]);
  });

  it("limits normal jobs globally and per root, FIFO, letting a job for a free root pass", async () => {
    const { pool, coordinator, status, submit } = setup({
      maxConcurrent: 3,
      maxConcurrentPerRoot: 2,
      fastLaneSlots: 2,
    });
    const first = job([copy("media")]);
    const second = job([copy("media")]);
    const third = job([copy("media")]);
    const other = job([copy("music")]);
    const last = job([copy("photos")]);
    await submit(first, second, third, other, last);
    expect(await status(third.id)).toBe("queued");
    expect(await status(other.id)).toBe("running");
    expect(await status(last.id)).toBe("queued");
    pool.workerFor(first.id)?.emit(succeed);
    pool.workerFor(first.id)?.emit(exit);
    await coordinator.idle();
    expect(await status(third.id)).toBe("running");
    expect(await status(last.id)).toBe("queued");
  });

  it("keeps a fast lane for small metadata plans", async () => {
    const { submit, status } = setup({ maxConcurrent: 1, maxConcurrentPerRoot: 1, fastLaneSlots: 1 });
    const big = job([copy()]);
    const waiting = job([copy()]);
    const small = job([mkdir()]);
    await submit(big, waiting, small);
    expect(await status(waiting.id)).toBe("queued");
    expect(await status(small.id)).toBe("running");
    expect(laneOf(job([{ type: "delete", path: path("media", "x") }]))).toBe("normal");
  });

  it("cancels a queued job at once and a running one through the worker", async () => {
    const { pool, coordinator, status, submit } = setup({
      maxConcurrent: 1,
      maxConcurrentPerRoot: 1,
      fastLaneSlots: 1,
    });
    const running = job([copy()]);
    const queued = job([copy()]);
    await submit(running, queued);
    unwrap(await coordinator.cancel(queued.id));
    expect(await status(queued.id)).toBe("cancelled");
    unwrap(await coordinator.cancel(running.id));
    expect(await status(running.id)).toBe("cancelling");
    const worker = pool.workerFor(running.id);
    expect(worker?.cancelReasons).toEqual(["user"]);
    unwrap(await coordinator.cancel(running.id));
    expect(worker?.cancelReasons).toEqual(["user"]);
    worker?.emit({ type: "exited", reason: "killedAfterCancel", exitCode: null, signal: "SIGKILL" });
    await coordinator.idle();
    expect(await status(running.id)).toBe("cancelled");
    expect((await coordinator.cancel(running.id)).ok).toBe(false);
  });

  it("counts a job that finished before its cancel took effect as cancelled", async () => {
    const { pool, coordinator, status, submit } = setup();
    const copying = job([copy()]);
    await submit(copying);
    unwrap(await coordinator.cancel(copying.id));
    pool.workerFor(copying.id)?.emit(succeed);
    pool.workerFor(copying.id)?.emit(exit);
    await coordinator.idle();
    expect(await status(copying.id)).toBe("cancelled");
  });

  it("asks a question, waits, and forwards the answer", async () => {
    const { pool, coordinator, status, events, submit } = setup();
    const copying = job([copy()]);
    await submit(copying);
    const worker = pool.workerFor(copying.id);
    const question = {
      questionId: "q1",
      kind: "conflict",
      source: path("media", "a"),
      target: path("media", "b"),
    } as const;
    worker?.emit({ type: "question", question });
    await coordinator.idle();
    expect(await status(copying.id)).toBe("waitingInput");
    expect(coordinator.pendingQuestion(copying.id)).toEqual(question);
    expect(events.ofType("job.question")).toHaveLength(1);
    const wrong = await coordinator.answer(copying.id, {
      questionId: "q2",
      resolution: "skip",
      applyToAll: false,
    });
    expect(!wrong.ok && wrong.error.code).toBe("VALIDATION_ERROR");
    unwrap(await coordinator.answer(copying.id, { questionId: "q1", resolution: "skip", applyToAll: true }));
    expect(await status(copying.id)).toBe("running");
    expect(worker?.answers).toEqual([{ questionId: "q1", resolution: "skip", applyToAll: true }]);
    expect(coordinator.pendingQuestion(copying.id)).toBeUndefined();
  });

  it("fails a job whose worker crashes, hangs or breaks the protocol, and keeps the others running", async () => {
    const { pool, coordinator, jobs, submit, status } = setup();
    const crashing = job([copy("a")]);
    const hanging = job([copy("b")]);
    const broken = job([copy("c")]);
    const waiting = job([copy("d")]);
    const healthy = job([copy("e")]);
    await submit(crashing, hanging, broken, waiting);
    pool.workerFor(waiting.id)?.emit({
      type: "question",
      question: { questionId: "q", kind: "conflict", source: path("d", "a"), target: path("d", "b") },
    });
    pool.workerFor(crashing.id)?.emit({ type: "exited", reason: "crashed", exitCode: 137, signal: null });
    pool
      .workerFor(hanging.id)
      ?.emit({ type: "exited", reason: "unresponsive", exitCode: null, signal: "SIGKILL" });
    pool
      .workerFor(broken.id)
      ?.emit({ type: "exited", reason: "protocolError", exitCode: null, signal: "SIGKILL" });
    pool.workerFor(waiting.id)?.emit({ type: "exited", reason: "crashed", exitCode: 1, signal: null });
    await coordinator.idle();
    await submit(healthy);
    const errorOf = async (id: JobId) => unwrap(await jobs.get(id)).error;
    expect(await errorOf(crashing.id)).toMatchObject({ code: "WORKER_CRASHED", details: { exitCode: 137 } });
    expect(await errorOf(hanging.id)).toMatchObject({ code: "WORKER_UNRESPONSIVE" });
    expect(await errorOf(broken.id)).toMatchObject({ code: "PROTOCOL_ERROR" });
    expect(await status(waiting.id)).toBe("failed");
    expect(await status(healthy.id)).toBe("running");
  });

  it("fails a job whose worker cannot be started and goes on with the queue", async () => {
    const { pool, submit, status } = setup({ maxConcurrent: 1, maxConcurrentPerRoot: 1, fastLaneSlots: 1 });
    pool.failNextStart = true;
    const failing = job([copy()]);
    const next = job([copy()]);
    await submit(failing, next);
    expect(await status(failing.id)).toBe("failed");
    expect(await status(next.id)).toBe("running");
  });

  it("reports a worker failure with its error", async () => {
    const { pool, coordinator, jobs, submit } = setup();
    const copying = job([copy()]);
    await submit(copying);
    pool.workerFor(copying.id)?.emit({
      type: "result",
      status: "failed",
      error: domainError("NO_SPACE", "The target is full"),
    });
    pool.workerFor(copying.id)?.emit(exit);
    await coordinator.idle();
    expect(unwrap(await jobs.get(copying.id))).toMatchObject({
      status: "failed",
      error: { code: "NO_SPACE" },
    });
  });

  it("recovers after a restart: active jobs are interrupted and cleaned up, queued ones run again", async () => {
    const { jobs, pool, coordinator, status } = setup({
      maxConcurrent: 1,
      maxConcurrentPerRoot: 1,
      fastLaneSlots: 1,
    });
    const wasRunning = { ...job([copy()], 1), status: "running" as const, startedAt: 1 };
    const wasWaiting = { ...job([copy()], 2), status: "waitingInput" as const, startedAt: 2 };
    const older = job([copy()], 3);
    const newer = job([copy()], 4);
    for (const item of [wasRunning, wasWaiting, newer, older]) unwrap(await jobs.save(item));
    unwrap(await coordinator.start());
    expect(await status(wasRunning.id)).toBe("interrupted");
    expect(await status(wasWaiting.id)).toBe("interrupted");
    expect(pool.orphanCleanups[0]?.map((item) => item.id).sort()).toEqual(
      [wasRunning.id, wasWaiting.id].sort(),
    );
    expect(await status(older.id)).toBe("running");
    expect(await status(newer.id)).toBe("queued");
  });

  it("passes completed steps to a resumed job and discards an interrupted one on cancel", async () => {
    const { jobs, pool, coordinator, submit, status } = setup();
    const interrupted = { ...job([copy()]), status: "interrupted" as const };
    unwrap(await jobs.save(interrupted));
    unwrap(
      await jobs.saveSteps(interrupted.id, [{ ref: "0:a" as never, status: "done", bytes: 1 } as never]),
    );
    await submit({ ...interrupted, status: "queued", attempt: 2 });
    expect(pool.workerFor(interrupted.id)?.request.completedSteps.size).toBe(1);
    const discarded = { ...job([copy()]), status: "interrupted" as const };
    unwrap(await jobs.save(discarded));
    unwrap(await coordinator.cancel(discarded.id));
    expect(await status(discarded.id)).toBe("cancelled");
  });

  it("refuses to submit a job that is not queued", async () => {
    const { coordinator } = setup();
    const result = await coordinator.submit({ ...job([copy()]), status: "draft" });
    expect(!result.ok && result.error.code).toBe("INVALID_TRANSITION");
  });
});
