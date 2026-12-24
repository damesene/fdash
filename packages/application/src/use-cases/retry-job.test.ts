import {
  type ConflictPolicy,
  createPlan,
  createPlanJob,
  domainError,
  err,
  type IntendedStep,
  type JobId,
  type Operation,
  OWNER_IDENTITY,
  type PlanId,
  stepIntent,
  stepRef,
  type UserIdentity,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { RootResolver } from "../mounts/root-resolver.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { createUseCases } from "./use-cases.ts";

/** Long after every item here was made. */
const NOW = 100_000;

const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };

async function failedJob(operations: readonly Operation[], conflictPolicy: ConflictPolicy = "ask") {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/docs/a.txt", "a")
    .seedFile("/docs/b.txt", "b")
    .seedDir("/backup");
  const roots = new InMemoryRootRegistry([media]);
  const fakes = jobTestDeps(clock);
  const pool = new FakeWorkerPool();
  const scheduler = new JobCoordinator({
    jobs: fakes.jobs,
    pool,
    events: fakes.events,
    clock,
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
  });
  const deps = {
    ...fakes,
    scheduler,
    roots,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    access: new FixedAccessPolicy("allow"),
    settings: new InMemoryUserSettingsRepository(),
    userData: new InMemoryUserDataStore([]),
    userDataKeys: [],
  };
  const plan = createPlan({
    id: "job-1" as PlanId,
    title: "Copy",
    origin: { kind: "core" },
    operations,
    conflictPolicy,
  });
  const job = {
    ...createPlanJob({ id: "job-1" as JobId, ownerId: OWNER_IDENTITY.id, plan, now: 1 }),
    status: "failed" as const,
    error: domainError("PERMISSION_DENIED", "The target is read-only"),
  };
  unwrap(await deps.jobs.save(job));
  return { useCases: createUseCases(deps), deps, fakes, pool, job, media };
}

const copyA: Operation = { type: "copy", from: p("/media/docs/a.txt"), to: p("/media/backup/a.txt") };
const moveA = {
  type: "move",
  from: p("/media/docs/a.txt"),
  to: p("/media/backup/a.txt"),
} satisfies Operation;
const moveB = {
  type: "move",
  from: p("/media/docs/b.txt"),
  to: p("/media/backup/b.txt"),
} satisfies Operation;

describe("retrying a failed job", () => {
  it("runs a new job with the plan and marks the failed one, once", async () => {
    const { useCases, deps, fakes, pool, job } = await failedJob([copyA], "ask");
    const retried = unwrap(await useCases.retryJob.execute(OWNER_IDENTITY, job.id));
    expect(retried.job.id).not.toBe(job.id);
    expect(retried.job).toMatchObject({ kind: "plan", status: "running", attempt: 2 });
    expect(retried.job.label).toEqual(job.label);
    expect(retried.job.plan?.operations).toEqual([copyA]);
    // `ask` would ask about every item the failed run copied already.
    expect(retried.job.plan?.conflictPolicy).toBe("skip");
    expect(pool.workers.map((worker) => worker.request.job.id)).toEqual([retried.job.id]);
    const old = unwrap(await deps.jobs.get(job.id));
    expect(old).toMatchObject({ status: "failed", retriedAs: retried.job.id, error: job.error });
    expect(fakes.events.ofType("job.updated").map((event) => event.job.id)).toContain(job.id);
    // A repeat answers the same retry instead of starting another one.
    const again = unwrap(await useCases.retryJob.execute(OWNER_IDENTITY, job.id));
    expect(again.job.id).toBe(retried.job.id);
    expect(pool.workers).toHaveLength(1);
  });

  it("does not check operations that finished, and gives the retry their steps", async () => {
    const { useCases, deps, job, media } = await failedJob([moveA, moveB], "overwrite");
    unwrap(
      await deps.jobs.saveSteps(job.id, [
        { seq: 1, operationIndex: 0, ref: stepRef(0, []), status: "done", bytes: 1 },
      ]),
    );
    unwrap(await media.remove(p("/media/docs/a.txt"), { recursive: false }));
    const retried = unwrap(await useCases.retryJob.execute(OWNER_IDENTITY, job.id));
    expect(retried.job.plan?.operations).toEqual([moveA, moveB]);
    expect(deps.jobs.stepsOf(retried.job.id)).toEqual(deps.jobs.stepsOf(job.id));
    expect(deps.jobs.stepsOf(retried.job.id)).toHaveLength(1);
    expect(retried.job.label).toEqual({
      kind: "move",
      items: { names: ["a.txt", "b.txt"], count: 2 },
      target: p("/media/backup"),
    });
    expect(retried.job.plan?.conflictPolicy).toBe("overwrite");
  });

  it("accepts a move the run did without reporting it, but not one whose file is lost", async () => {
    const { useCases, deps, job, media } = await failedJob([moveA, moveB], "overwrite");
    const intended = async (operation: typeof moveA, index: number): Promise<IntendedStep> => ({
      operationIndex: index,
      ref: stepRef(index, []),
      source: operation.from,
      target: operation.to,
      intent: stepIntent(unwrap(await media.stat(operation.from)), undefined, NOW),
    });
    unwrap(await deps.jobs.saveIntents(job.id, [await intended(moveA, 0), await intended(moveB, 1)]));
    unwrap(await media.rename(moveA.from, moveA.to, { overwrite: false }));
    const retried = unwrap(await useCases.retryJob.execute(OWNER_IDENTITY, job.id));
    expect(retried.job.plan?.operations).toEqual([moveA, moveB]);

    const lost = await failedJob([moveA], "overwrite");
    const intent = stepIntent(unwrap(await lost.media.stat(moveA.from)), undefined, NOW);
    unwrap(
      await lost.deps.jobs.saveIntents(lost.job.id, [
        { operationIndex: 0, ref: stepRef(0, []), source: moveA.from, target: moveA.to, intent },
      ]),
    );
    unwrap(await lost.media.remove(moveA.from, { recursive: false }));
    lost.media.seedFile("/backup/a.txt", "someone else's");
    for (const number of [undefined, intent.source.identity]) {
      // The second time it has the number the lost file had.
      if (number !== undefined) lost.media.reuseIdentity("/backup/a.txt", number);
      const refused = await lost.useCases.retryJob.execute(OWNER_IDENTITY, lost.job.id);
      expect(!refused.ok && refused.error.code).toBe("NOT_FOUND");
    }
  });

  it("gives the retry what the run recorded, before its worker starts", async () => {
    const { useCases, deps, pool, job, media } = await failedJob([moveA, moveB]);
    const intended: IntendedStep = {
      operationIndex: 1,
      ref: stepRef(1, []),
      source: moveB.from,
      target: moveB.to,
      intent: stepIntent(unwrap(await media.stat(moveB.from)), undefined, NOW),
    };
    unwrap(await deps.jobs.saveIntents(job.id, [intended]));
    const step = { seq: 1, bytes: 0 } as const;
    // The copy was made, but its source could not be removed.
    unwrap(
      await deps.jobs.saveSteps(job.id, [
        { ...step, operationIndex: 0, ref: stepRef(0, []), status: "done" },
        { ...step, operationIndex: 1, ref: stepRef(1, []), status: "failed", errorCode: "PERMISSION_DENIED" },
      ]),
    );
    const retried = unwrap(await useCases.retryJob.execute(OWNER_IDENTITY, job.id));
    expect(retried.job.plan?.operations).toEqual([moveA, moveB]);
    expect(pool.workers).toHaveLength(1);
    const given = await pool.workers[0]?.request.recordedSteps.page({ limit: 10 });
    expect(given).toEqual({
      ok: true,
      value: {
        steps: [
          { ref: "0:", status: "done" },
          { ref: "1:", status: "started", target: moveB.to, intent: intended.intent },
        ],
        more: false,
      },
    });
  });

  it("keeps the failed job and no other when the recorded steps cannot be stored", async () => {
    const { useCases, deps, pool, job, media } = await failedJob([moveA]);
    const intent = stepIntent(unwrap(await media.stat(moveA.from)), undefined, NOW);
    const ref = stepRef(0, []);
    unwrap(
      await deps.jobs.saveIntents(job.id, [
        { operationIndex: 0, ref, source: moveA.from, target: moveA.to, intent },
      ]),
    );
    deps.jobs.copyRecordedSteps = async () => err(domainError("IO_ERROR", "The disk is full"));
    const refused = await useCases.retryJob.execute(OWNER_IDENTITY, job.id);
    expect(!refused.ok && refused.error.code).toBe("IO_ERROR");
    expect(unwrap(await deps.jobs.list({ owner: "all" })).map(({ id }) => id)).toEqual([job.id]);
    expect(unwrap(await deps.jobs.get(job.id)).retriedAs).toBeUndefined();
    expect(pool.workers).toHaveLength(0);
  });

  it("answers one retry to two requests at the same moment", async () => {
    const { useCases, deps, pool, job } = await failedJob([
      { type: "copy", from: p("/media/docs/a.txt"), to: p("/media/backup/a.txt") },
    ]);
    const answers = await Promise.all([
      useCases.retryJob.execute(OWNER_IDENTITY, job.id),
      useCases.retryJob.execute(OWNER_IDENTITY, job.id),
    ]);
    const [first, second] = answers.map((answer) => unwrap(answer).job.id);
    expect(second).toBe(first);
    expect(unwrap(await deps.jobs.get(job.id)).retriedAs).toBe(first);
    expect(pool.workers).toHaveLength(1);
  });

  it("answers the retry of another request when that one moved the files meanwhile", async () => {
    const { useCases, deps, job, media } = await failedJob([
      { type: "move", from: p("/media/docs/a.txt"), to: p("/media/backup/a.txt") },
    ]);
    const { recordedSteps } = deps.jobs;
    let first: string | undefined;
    deps.jobs.recordedSteps = async (...asked) => {
      deps.jobs.recordedSteps = recordedSteps;
      first = unwrap(await useCases.retryJob.execute(OWNER_IDENTITY, job.id)).job.id;
      unwrap(await media.rename(p("/media/docs/a.txt"), p("/media/backup/a.txt"), { overwrite: false }));
      return recordedSteps.apply(deps.jobs, asked);
    };
    const second = unwrap(await useCases.retryJob.execute(OWNER_IDENTITY, job.id));
    expect(first).toBeDefined();
    expect(second.job.id).toBe(first);
  });

  it("does not check an operation whose source's name was used again by a later one", async () => {
    const rename = (from: string, newName: string): Operation => ({
      type: "rename",
      path: p(`/media/docs/${from}`),
      newName: newName as never,
    });
    const operations = [rename("a.txt", "c.txt"), rename("b.txt", "a.txt"), copyA];
    for (const reported of [true, false]) {
      const { useCases, deps, job, media } = await failedJob(operations, "overwrite");
      const intended: IntendedStep = {
        operationIndex: 0,
        ref: stepRef(0, []),
        source: p("/media/docs/a.txt"),
        target: p("/media/docs/c.txt"),
        intent: stepIntent(unwrap(await media.stat(p("/media/docs/a.txt"))), undefined, NOW),
      };
      unwrap(await deps.jobs.saveIntents(job.id, [intended]));
      const done = (operationIndex: number) => ({
        seq: operationIndex + 1,
        operationIndex,
        ref: stepRef(operationIndex, []),
        status: "done" as const,
        bytes: 1,
      });
      unwrap(await deps.jobs.saveSteps(job.id, reported ? [done(0), done(1)] : [done(1)]));
      unwrap(await media.rename(p("/media/docs/a.txt"), p("/media/docs/c.txt"), { overwrite: false }));
      unwrap(await media.rename(p("/media/docs/b.txt"), p("/media/docs/a.txt"), { overwrite: false }));
      const retried = unwrap(await useCases.retryJob.execute(OWNER_IDENTITY, job.id));
      expect(retried.job.plan?.operations).toEqual(operations);
    }
  });

  it("refuses a plan whose sources are gone, with the reason, and keeps the failed job", async () => {
    const { useCases, deps, job, media } = await failedJob([copyA]);
    unwrap(await media.remove(p("/media/docs/a.txt"), { recursive: false }));
    const refused = await useCases.retryJob.execute(OWNER_IDENTITY, job.id);
    expect(!refused.ok && refused.error.code).toBe("NOT_FOUND");
    expect(unwrap(await deps.jobs.get(job.id)).retriedAs).toBeUndefined();
  });

  it("refuses a job that did not fail and someone else's job", async () => {
    const { useCases, deps, job } = await failedJob([copyA]);
    const foreign = await useCases.retryJob.execute(guest, job.id);
    expect(!foreign.ok && foreign.error.code).toBe("NOT_FOUND");
    unwrap(await deps.jobs.save({ ...job, status: "succeeded" }));
    const done = await useCases.retryJob.execute(OWNER_IDENTITY, job.id);
    expect(!done.ok && done.error.code).toBe("INVALID_TRANSITION");
  });

  it("refuses a plugin plan whose plugin no longer offers the operation", async () => {
    const { useCases, job } = await failedJob([
      {
        type: "pluginOperation",
        pluginId: "archive-zip",
        operationId: "unpack",
        input: null,
        inputs: [p("/media/docs/a.txt")],
        declaredOutputs: [p("/media/backup")],
      },
    ]);
    const refused = await useCases.retryJob.execute(OWNER_IDENTITY, job.id);
    expect(refused.ok).toBe(false);
  });
});
