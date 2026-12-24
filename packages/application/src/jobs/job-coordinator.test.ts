import {
  createPlan,
  createPlanJob,
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  type Operation,
  OWNER_USER_ID,
  type PlanId,
  parseEntryName,
  parseRootId,
  type Result,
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
import { JobCoordinator } from "./job-coordinator.ts";
import { laneOf } from "./job-rules.ts";
import { asPrepared } from "./prepared-retries.ts";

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

/** A repository whose `save` fails while `failSaves` is set (a full disk, a locked database). */
class FlakyJobRepository extends InMemoryJobRepository {
  failSaves = false;
  saves = 0;

  override async save(job: Job): Promise<Result<void, DomainError>> {
    if (this.failSaves) return err(domainError("IO_ERROR", "Simulated save failure"));
    this.saves += 1;
    return super.save(job);
  }
}

function setup(limits = { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 }) {
  const jobs = new FlakyJobRepository();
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
    for (const item of queued) unwrap(await coordinator.submit(item));
  };
  return { jobs, pool, events, clock, coordinator, status, submit };
}

const succeed = { type: "result", status: "succeeded" } as const;
const conflictQuestion = {
  questionId: "q1",
  kind: "conflict",
  source: path("media", "a"),
  target: path("media", "b"),
} as const;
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
    expect(unwrap(await jobs.recordedSteps(copying.id, { limit: 10 })).steps).toHaveLength(1);
    expect(events.ofType("job.progress")).toHaveLength(1);
    expect(events.ofType("job.updated").map((event) => event.job.status)).toEqual([
      "queued",
      "running",
      "succeeded",
    ]);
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
    expect(coordinator.live(copying.id)?.question).toEqual(question);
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
    expect(coordinator.live(copying.id)?.question).toBeUndefined();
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

  describe("the search for temporary files of an interrupted job", () => {
    /** A server that starts with an interrupted job, whose search ends as `answer` says. */
    const interrupted = async (answer: Promise<boolean>) => {
      const all = setup();
      const copying = job([copy()]);
      await all.submit(copying);
      await all.coordinator.interruptRunning();
      all.pool.searched = answer;
      unwrap(await all.coordinator.start());
      await all.coordinator.idle();
      expect(all.pool.orphanCleanups.at(-1)?.map(({ id }) => id)).toEqual([copying.id]);
      const succeed = async () => {
        unwrap(await all.jobs.save({ ...copying, status: "succeeded", startedAt: 1, finishedAt: 2 }));
      };
      const again = () => all.pool.secondSearches.map((jobs) => jobs.map(({ id }) => id));
      return { ...all, id: copying.id, succeed, again };
    };

    it("is made again after the job has ended when it was cut off, until it ends well", async () => {
      const { jobs, pool, coordinator, id, succeed, again } = await interrupted(Promise.resolve(false));
      expect(unwrap(await jobs.unsearchedJobs())).toEqual([id]);
      await succeed();
      unwrap(await coordinator.start());
      await coordinator.idle();
      expect(unwrap(await jobs.unsearchedJobs())).toEqual([id]);
      pool.searched = Promise.resolve(true);
      for (let start = 0; start < 2; start += 1) {
        unwrap(await coordinator.start());
        await coordinator.idle();
        expect(again()).toEqual([[id], [id]]);
        expect(unwrap(await jobs.unsearchedJobs())).toEqual([]);
      }
    });

    it("ends for each job by itself: one whose folder does not answer keeps only its own mark", async () => {
      const { jobs, pool, coordinator } = setup();
      const [dead, other] = [job([copy()]), job([copy()])];
      for (const one of [dead, other]) unwrap(await jobs.save({ ...one, status: "succeeded" }));
      unwrap(await jobs.markUnsearched([dead.id, other.id]));
      pool.unreachable.add(dead.id);
      unwrap(await coordinator.start());
      await coordinator.idle();
      expect(unwrap(await jobs.unsearchedJobs())).toEqual([dead.id]);
    });

    it("is made again when the server ended before it did", async () => {
      const { jobs, pool, coordinator, id, succeed, again } = await interrupted(new Promise(() => undefined));
      expect(unwrap(await jobs.unsearchedJobs())).toEqual([id]);
      await succeed();
      pool.searched = Promise.resolve(true);
      unwrap(await coordinator.start());
      await coordinator.idle();
      expect(again()).toEqual([[id]]);
      expect(unwrap(await jobs.unsearchedJobs())).toEqual([]);
    });

    it("is not repeated when it looked everywhere", async () => {
      const { jobs, coordinator, succeed, again } = await interrupted(Promise.resolve(true));
      expect(unwrap(await jobs.unsearchedJobs())).toEqual([]);
      await succeed();
      unwrap(await coordinator.start());
      expect(again()).toEqual([]);
    });

    it("stays with the usual search while the job is interrupted", async () => {
      const { jobs, pool, coordinator, id, again } = await interrupted(Promise.resolve(false));
      pool.searched = Promise.resolve(true);
      unwrap(await coordinator.start());
      await coordinator.idle();
      expect(again()).toEqual([]);
      expect(pool.orphanCleanups.at(-1)?.map((job) => job.id)).toEqual([id]);
      expect(unwrap(await jobs.unsearchedJobs())).toEqual([]);
    });
  });

  it("remembers files a killed job had to leave, and removes them at the next start", async () => {
    const { jobs, pool, coordinator, submit, status } = setup();
    const copying = job([copy()]);
    await submit(copying);
    const leftFiles = [path("media", "out", ".fdash-partial-x-1")];
    pool
      .workerFor(copying.id)
      ?.emit({ type: "exited", reason: "unresponsive", exitCode: null, signal: "SIGKILL", leftFiles });
    await coordinator.idle();
    expect(await status(copying.id)).toBe("failed");
    // The user may remove the job from the history meanwhile.
    unwrap(await coordinator.discard(copying.id));
    const left = [{ jobId: copying.id, files: leftFiles }];
    pool.removesLeftFiles = false;
    unwrap(await coordinator.start());
    await coordinator.idle();
    expect(pool.leftCleanups).toEqual([left]);
    expect(unwrap(await jobs.leftFiles())).toEqual(left);
    pool.removesLeftFiles = true;
    unwrap(await coordinator.start());
    await coordinator.idle();
    expect(pool.leftCleanups).toEqual([left, left]);
    expect(unwrap(await jobs.leftFiles())).toEqual([]);
    unwrap(await coordinator.start());
    expect(pool.leftCleanups).toHaveLength(2);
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

  it("cleans up again after a job whose cleanup an earlier start may not have ended", async () => {
    const { jobs, pool, coordinator } = setup();
    const interrupted = { ...job([copy()]), status: "interrupted" as const };
    unwrap(await jobs.save(interrupted));
    unwrap(await coordinator.start());
    expect(pool.orphanCleanups.flat().map(({ id }) => id)).toEqual([interrupted.id]);
  });

  it.each(["queues", "removes"] as const)(
    "%s a retry whose preparation the server's stop cut off",
    async (what) => {
      const { jobs, coordinator, status } = setup();
      const retry = asPrepared(job([copy()]));
      const failed = {
        ...job([copy()]),
        status: "failed" as const,
        // Marked last, once the retry has every step.
        ...(what === "queues" ? { retriedAs: retry.id } : {}),
      };
      for (const one of [retry, failed]) unwrap(await jobs.save(one));
      unwrap(await coordinator.start());
      if (what === "queues") expect(await status(retry.id)).toBe("running");
      else expect((await jobs.get(retry.id)).ok).toBe(false);
      expect(await status(failed.id)).toBe("failed");
    },
  );

  it("passes recorded steps to a resumed job and discards an interrupted one on cancel", async () => {
    const { jobs, pool, coordinator, status } = setup();
    const interrupted = { ...job([copy()]), status: "interrupted" as const };
    unwrap(await jobs.save(interrupted));
    unwrap(
      await jobs.saveSteps(interrupted.id, [{ ref: "0:a" as never, status: "done", bytes: 1 } as never]),
    );
    const resumed = unwrap(await coordinator.resume(interrupted.id));
    expect(resumed).toMatchObject({ status: "running", attempt: 2 });
    const source = pool.workerFor(interrupted.id)?.request.recordedSteps;
    expect(source && unwrap(await source.page({ limit: 10 }))).toEqual({
      steps: [{ ref: "0:a", status: "done" }],
      more: false,
    });
    const again = await coordinator.resume(interrupted.id);
    expect(!again.ok && again.error.code).toBe("INVALID_TRANSITION");
    const discarded = { ...job([copy()]), status: "interrupted" as const };
    unwrap(await jobs.save(discarded));
    unwrap(await coordinator.cancel(discarded.id));
    expect(await status(discarded.id)).toBe("cancelled");
  });

  it("refuses to resume a job that is not resumable", async () => {
    const { jobs, coordinator, pool } = setup();
    const broken = {
      ...job([copy()]),
      status: "interrupted" as const,
      notResumable: { reason: "stored in an unknown format" },
    };
    unwrap(await jobs.save(broken));
    const refused = await coordinator.resume(broken.id);
    expect(!refused.ok && refused.error.code).toBe("INVALID_TRANSITION");
    expect(pool.workers).toHaveLength(0);
  });

  it("publishes the queued status of a resumed job that waits for a slot", async () => {
    const { jobs, coordinator, events, status, submit } = setup({
      maxConcurrent: 1,
      maxConcurrentPerRoot: 1,
      fastLaneSlots: 1,
    });
    await submit(job([copy()]));
    const interrupted = { ...job([copy()]), status: "interrupted" as const };
    unwrap(await jobs.save(interrupted));
    unwrap(await coordinator.resume(interrupted.id));
    expect(await status(interrupted.id)).toBe("queued");
    const published = events.ofType("job.updated").filter((event) => event.job.id === interrupted.id);
    expect(published.map((event) => [event.job.status, event.job.attempt])).toEqual([["queued", 2]]);
  });

  it("serialises resume and discard of one interrupted job: never both", async () => {
    for (const order of ["resumeFirst", "discardFirst"] as const) {
      const { jobs, coordinator, pool, events } = setup();
      const interrupted = { ...job([copy()]), status: "interrupted" as const };
      unwrap(await jobs.save(interrupted));
      const [resumed, discarded] =
        order === "resumeFirst"
          ? await Promise.all([coordinator.resume(interrupted.id), coordinator.discard(interrupted.id)])
          : await Promise.all([coordinator.discard(interrupted.id), coordinator.resume(interrupted.id)]).then(
              ([d, r]) => [r, d] as const,
            );
      await coordinator.idle();
      const stored = await jobs.get(interrupted.id);
      if (order === "resumeFirst") {
        expect(resumed.ok).toBe(true);
        expect(!discarded.ok && discarded.error.code).toBe("INVALID_TRANSITION");
        expect(unwrap(stored).status).toBe("running");
        expect(pool.workers).toHaveLength(1);
      } else {
        expect(discarded.ok).toBe(true);
        expect(!resumed.ok && resumed.error.code).toBe("NOT_FOUND");
        expect(stored.ok).toBe(false);
        expect(pool.workers).toHaveLength(0);
        expect(events.ofType("job.removed")).toEqual([
          { type: "job.removed", jobId: interrupted.id, ownerId: OWNER_USER_ID },
        ]);
      }
    }
  });

  it("removes finished jobs with an event and refuses queued and active ones", async () => {
    const { pool, coordinator, events, jobs, submit } = setup({
      maxConcurrent: 1,
      maxConcurrentPerRoot: 1,
      fastLaneSlots: 1,
    });
    const running = job([copy()]);
    const queued = job([copy()]);
    await submit(running, queued);
    for (const id of [running.id, queued.id]) {
      const refused = await coordinator.discard(id);
      expect(!refused.ok && refused.error.code).toBe("INVALID_TRANSITION");
    }
    pool.workerFor(running.id)?.emit(succeed);
    pool.workerFor(running.id)?.emit(exit);
    await coordinator.idle();
    unwrap(await coordinator.discard(running.id));
    expect((await jobs.get(running.id)).ok).toBe(false);
    expect(events.ofType("job.removed").map((event) => event.jobId)).toEqual([running.id]);
    const missing = await coordinator.discard(running.id);
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
  });

  it("saves a plan's job once when it is submitted twice at the same time", async () => {
    const { jobs, coordinator, pool, events } = setup();
    const copying = job([copy()]);
    const [first, second] = await Promise.all([coordinator.submit(copying), coordinator.submit(copying)]);
    expect(unwrap(first).status).toBe("running");
    expect(unwrap(second).status).toBe("running");
    expect(pool.workers).toHaveLength(1);
    expect(unwrap(await jobs.get(copying.id)).status).toBe("running");
    expect(events.ofType("job.updated").map((event) => event.job.status)).toEqual(["queued", "running"]);
    // After it finished, a late repeat answers the stored job and runs nothing.
    pool.workerFor(copying.id)?.emit(succeed);
    pool.workerFor(copying.id)?.emit(exit);
    await coordinator.idle();
    expect(unwrap(await coordinator.submit(copying)).status).toBe("succeeded");
    expect(pool.workers).toHaveLength(1);
  });

  it("runs small plans in the normal lane when the fast lane has no slots", async () => {
    const { submit, status, pool, coordinator } = setup({
      maxConcurrent: 1,
      maxConcurrentPerRoot: 1,
      fastLaneSlots: 0,
    });
    const small = job([mkdir()]);
    const next = job([mkdir()]);
    await submit(small, next);
    expect(await status(small.id)).toBe("running");
    expect(await status(next.id)).toBe("queued");
    pool.workerFor(small.id)?.emit(succeed);
    pool.workerFor(small.id)?.emit(exit);
    await coordinator.idle();
    expect(await status(next.id)).toBe("running");
  });

  it("fails queued jobs that cannot run after a restart instead of starting them", async () => {
    const { jobs, pool, coordinator, status } = setup();
    const unreadable = {
      ...job([copy("a")], 1),
      attempt: 2,
      notResumable: { reason: "its steps were recorded in format 0, this build reads 1" },
    };
    const { plan: _plan, ...withoutPlan } = job([copy("b")], 2);
    const fine = job([copy("c")], 3);
    for (const item of [unreadable, withoutPlan, fine]) unwrap(await jobs.save(item));
    unwrap(await coordinator.start());
    expect(unwrap(await jobs.get(unreadable.id))).toMatchObject({
      status: "failed",
      error: { code: "UNSUPPORTED", details: { reason: "notResumable" } },
    });
    expect(unwrap(await jobs.get(unreadable.id)).error?.message).toContain("format 0");
    expect(await status(withoutPlan.id)).toBe("failed");
    expect(await status(fine.id)).toBe("running");
    expect(pool.workers.map((worker) => worker.request.job.id)).toEqual([fine.id]);
  });

  it("keeps a job queued when its running status cannot be saved, and starts it later", async () => {
    const { jobs, pool, coordinator, status, submit } = setup();
    jobs.failSaves = true;
    const refused = await coordinator.submit(job([copy("a")]));
    expect(!refused.ok && refused.error.code).toBe("IO_ERROR");
    jobs.failSaves = false;
    const later = job([copy("b")]);
    const save = jobs.save.bind(jobs);
    let failRunning = true;
    jobs.save = async (item: Job) =>
      failRunning && item.status === "running" ? err(domainError("IO_ERROR", "Simulated")) : save(item);
    unwrap(await coordinator.submit(later));
    expect(await status(later.id)).toBe("queued");
    expect(pool.workers).toHaveLength(0);
    failRunning = false;
    await submit(job([copy("c")]));
    expect(await status(later.id)).toBe("running");
    expect(pool.workerFor(later.id)).toBeDefined();
  });

  it("keeps an unsaved status in memory, so the job can still be cancelled or resumed", async () => {
    const { jobs, coordinator, pool, events } = setup();
    const wasRunning = { ...job([copy()], 1), status: "running" as const, startedAt: 1 };
    unwrap(await jobs.save(wasRunning));
    jobs.failSaves = true;
    unwrap(await coordinator.start());
    expect(unwrap(await jobs.get(wasRunning.id)).status).toBe("running");
    expect(coordinator.live(wasRunning.id)?.job.status).toBe("interrupted");
    expect(events.ofType("job.updated").map((event) => event.job.status)).toEqual(["interrupted"]);
    expect(pool.orphanCleanups[0]?.map((item) => item.id)).toEqual([wasRunning.id]);
    jobs.failSaves = false;
    const resumed = unwrap(await coordinator.resume(wasRunning.id));
    expect(resumed).toMatchObject({ status: "running", attempt: 2 });
    expect(coordinator.live(wasRunning.id)?.job.status).toBe("running");
    expect(unwrap(await jobs.get(wasRunning.id)).status).toBe("running");
  });

  it("keeps the final status of a job whose save fails when its worker ends", async () => {
    const { jobs, coordinator, pool, submit } = setup();
    const copying = job([copy()]);
    await submit(copying);
    jobs.failSaves = true;
    pool.workerFor(copying.id)?.emit(succeed);
    pool.workerFor(copying.id)?.emit(exit);
    await coordinator.idle();
    expect(coordinator.live(copying.id)?.job.status).toBe("succeeded");
    jobs.failSaves = false;
    unwrap(await coordinator.discard(copying.id));
    expect(coordinator.live(copying.id)).toBeUndefined();
  });

  it("publishes a question whose waiting status cannot be saved, and goes on with the answer", async () => {
    // R-B3: the worker waits for an answer either way; the question must reach the user.
    const { jobs, coordinator, pool, status, submit, events } = setup();
    const copying = job([copy()]);
    await submit(copying);
    const worker = pool.workerFor(copying.id);
    jobs.failSaves = true;
    worker?.emit({ type: "question", question: conflictQuestion });
    await coordinator.idle();
    expect(await status(copying.id)).toBe("running");
    expect(coordinator.live(copying.id)).toMatchObject({
      job: { status: "waitingInput" },
      question: conflictQuestion,
    });
    expect(events.ofType("job.question").map((event) => event.question)).toEqual([conflictQuestion]);
    expect(events.ofType("job.updated").map((event) => event.job.status)).toEqual([
      "queued",
      "running",
      "waitingInput",
    ]);
    jobs.failSaves = false;
    unwrap(await coordinator.answer(copying.id, { questionId: "q1", resolution: "skip", applyToAll: false }));
    expect(worker?.answers).toEqual([{ questionId: "q1", resolution: "skip", applyToAll: false }]);
    expect(await status(copying.id)).toBe("running");
    expect(coordinator.live(copying.id)?.job.status).toBe("running");
  });

  it("cancels a job waiting for input through its worker", async () => {
    const { pool, coordinator, status, submit, events } = setup();
    const copying = job([copy()]);
    await submit(copying);
    const worker = pool.workerFor(copying.id);
    worker?.emit({ type: "question", question: conflictQuestion });
    await coordinator.idle();
    unwrap(await coordinator.cancel(copying.id));
    expect(await status(copying.id)).toBe("cancelling");
    expect(worker?.cancelReasons).toEqual(["user"]);
    expect(coordinator.live(copying.id)?.question).toBeUndefined();
    worker?.emit({ type: "exited", reason: "killedAfterCancel", exitCode: null, signal: "SIGKILL" });
    await coordinator.idle();
    expect(await status(copying.id)).toBe("cancelled");
    expect(events.ofType("job.updated").map((event) => event.job.status)).toEqual([
      "queued",
      "running",
      "waitingInput",
      "cancelling",
      "cancelled",
    ]);
  });

  it("fails a job whose worker ends while it waits for input, passing through running", async () => {
    const { pool, coordinator, jobs, submit, events } = setup();
    const copying = job([copy()]);
    await submit(copying);
    const worker = pool.workerFor(copying.id);
    worker?.emit({ type: "question", question: conflictQuestion });
    worker?.emit({ type: "exited", reason: "crashed", exitCode: 1, signal: null });
    await coordinator.idle();
    expect(unwrap(await jobs.get(copying.id))).toMatchObject({
      status: "failed",
      error: { code: "WORKER_CRASHED", details: { exitCode: 1 } },
    });
    expect(coordinator.live(copying.id)).toBeUndefined();
    expect(events.ofType("job.updated").map((event) => event.job.status)).toEqual([
      "queued",
      "running",
      "waitingInput",
      "failed",
    ]);
  });

  it("refuses to submit a job that is not queued", async () => {
    const { coordinator } = setup();
    const result = await coordinator.submit({ ...job([copy()]), status: "draft" });
    expect(!result.ok && result.error.code).toBe("INVALID_TRANSITION");
  });
});
