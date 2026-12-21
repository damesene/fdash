import {
  createPlan,
  createPlanJob,
  type JobId,
  OWNER_IDENTITY,
  type PlanId,
  parseEntryName,
  type UserIdentity,
  unwrap,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { RootResolver } from "../mounts/root-resolver.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import {
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserSettingsRepository,
} from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { createUseCases } from "./use-cases.ts";

const name = (text: string) => unwrap(parseEntryName(text));
const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };

function setup(options: { readonly coordinator?: boolean } = {}) {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/docs/a.txt", "a")
    .seedFile("/docs/b.txt", "b")
    .seedDir("/backup");
  const archive = new InMemoryVfs({ rootId: "archive" as never, clock, capabilities: { writable: false } });
  const roots = new InMemoryRootRegistry([media, archive]);
  const fakes = jobTestDeps(clock);
  const pool = new FakeWorkerPool();
  const coordinator = new JobCoordinator({
    jobs: fakes.jobs,
    pool,
    events: fakes.events,
    clock,
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
  });
  const deps = {
    ...fakes,
    ...(options.coordinator === true ? { scheduler: coordinator } : {}),
    roots,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    access: new FixedAccessPolicy("allow"),
    settings: new InMemoryUserSettingsRepository(),
    tabSets: new InMemoryTabSetRepository(),
    bookmarks: new InMemoryBookmarkRepository(),
    userData: new InMemoryUserDataStore([]),
    userDataKeys: [],
  };
  return { deps, fakes, pool, useCases: createUseCases(deps), clock };
}

const copyRequest = {
  kind: "copy",
  sources: [p("/media/docs/a.txt"), p("/media/docs/b.txt")],
  targetDir: p("/media/backup"),
  conflictPolicy: "ask",
} as const;

describe("preparing plans", () => {
  it("builds, validates and keeps a copy plan with its expiry", async () => {
    const { useCases, clock } = setup();
    const stored = unwrap(await useCases.preparePlan.execute(OWNER_IDENTITY, copyRequest));
    expect(stored.plan.operations).toHaveLength(2);
    expect(stored.plan.operations[0]).toMatchObject({ type: "copy", to: p("/media/backup/a.txt") });
    expect(stored.expiresAt).toBe(clock.now() + 30 * 60 * 1000);
    const again = unwrap(await useCases.getPlan.execute(OWNER_IDENTITY, stored.plan.id));
    expect(again.plan).toEqual(stored.plan);
    expect((await useCases.getPlan.execute(guest, stored.plan.id)).ok).toBe(false);
  });

  it("refuses missing sources, a target that is not a folder, writes to read-only roots and cycles", async () => {
    const { useCases } = setup();
    const code = async (request: Parameters<typeof useCases.preparePlan.execute>[1]) => {
      const result = await useCases.preparePlan.execute(OWNER_IDENTITY, request);
      return result.ok ? "ok" : result.error.code;
    };
    expect(await code({ ...copyRequest, sources: [p("/media/docs/missing.txt")] })).toBe("NOT_FOUND");
    expect(
      await code({ ...copyRequest, sources: [p("/media/docs/a.txt")], targetDir: p("/media/docs/b.txt") }),
    ).toBe("NOT_A_DIRECTORY");
    expect(await code({ ...copyRequest, targetDir: p("/archive") })).toBe("VALIDATION_ERROR");
    expect(await code({ ...copyRequest, sources: [p("/media/docs")], targetDir: p("/media/docs") })).toBe(
      "VALIDATION_ERROR",
    );
    expect(await code({ kind: "mkdir", parent: p("/media/docs"), name: name("new") })).toBe("ok");
    expect(await code({ kind: "rename", path: p("/media/docs/a.txt"), newName: name("c.txt") })).toBe("ok");
  });
});

describe("preparing a folder tree", () => {
  const folders = (...paths: string[][]) => ({
    kind: "folders" as const,
    parent: p("/media/backup"),
    folders: paths.map((names) => names.map(name)),
  });

  it("creates nested folders in one plan, though their parents do not exist yet", async () => {
    const { useCases } = setup();
    const stored = unwrap(await useCases.preparePlan.execute(OWNER_IDENTITY, folders(["x", "y"], ["z"])));
    expect(stored.plan.operations).toEqual([
      { type: "mkdir", path: p("/media/backup/x") },
      { type: "mkdir", path: p("/media/backup/z") },
      { type: "mkdir", path: p("/media/backup/x/y") },
    ]);
    // A folder that exists already is kept: its mkdir is part of the plan and done when it runs.
    expect((await useCases.preparePlan.execute(OWNER_IDENTITY, folders(["x"]))).ok).toBe(true);
  });

  it("refuses a folder where a file of that name is, a missing parent and a denied write", async () => {
    const { useCases, deps } = setup();
    const onFile = await useCases.preparePlan.execute(OWNER_IDENTITY, {
      ...folders(["a.txt", "sub"]),
      parent: p("/media/docs"),
    });
    expect(onFile.ok ? "ok" : onFile.error.code).toBe("ALREADY_EXISTS");
    const missing = await useCases.preparePlan.execute(OWNER_IDENTITY, {
      ...folders(["x"]),
      parent: p("/media/missing"),
    });
    expect(missing.ok ? "ok" : missing.error.code).toBe("NOT_FOUND");
    const denied = createUseCases({ ...deps, access: new FixedAccessPolicy("deny") });
    expect((await denied.preparePlan.execute(OWNER_IDENTITY, folders(["x"]))).ok).toBe(false);
  });
});

describe("submitting plans", () => {
  it("queues a job named after the plan, once, even when submitted twice", async () => {
    const { useCases, fakes } = setup();
    const stored = unwrap(await useCases.preparePlan.execute(OWNER_IDENTITY, copyRequest));
    const first = unwrap(await useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id));
    expect(first.job).toMatchObject({ id: stored.plan.id, status: "queued", ownerId: OWNER_IDENTITY.id });
    const second = unwrap(await useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id));
    expect(second.job.id).toBe(first.job.id);
    expect(fakes.scheduler.submitted).toHaveLength(1);
    expect((await useCases.getPlan.execute(OWNER_IDENTITY, stored.plan.id)).ok).toBe(false);
  });

  it("starts one job when the same plan is submitted twice at the same time", async () => {
    const { useCases, pool, fakes } = setup({ coordinator: true });
    const stored = unwrap(await useCases.preparePlan.execute(OWNER_IDENTITY, copyRequest));
    const [first, second] = await Promise.all([
      useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id),
      useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id),
    ]);
    expect(unwrap(first).job.id).toBe(stored.plan.id);
    expect(unwrap(second).job.id).toBe(stored.plan.id);
    expect(pool.workers).toHaveLength(1);
    expect(unwrap(await fakes.jobs.get(stored.plan.id as string as JobId)).status).toBe("running");
  });

  it("leaves out deselected operations and refuses indexes out of range or another user's plan", async () => {
    const { useCases } = setup();
    const stored = unwrap(await useCases.preparePlan.execute(OWNER_IDENTITY, copyRequest));
    const wrong = await useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id, [5]);
    expect(!wrong.ok && wrong.error.code).toBe("VALIDATION_ERROR");
    const foreign = await useCases.submitPlan.execute(guest, stored.plan.id);
    expect(!foreign.ok && foreign.error.code).toBe("PLAN_EXPIRED");
    const job = unwrap(await useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id, [0]));
    expect(job.job.plan?.operations).toHaveLength(1);
  });

  it("checks the paths again at submission", async () => {
    const { useCases, deps } = setup();
    const stored = unwrap(await useCases.preparePlan.execute(OWNER_IDENTITY, copyRequest));
    const media = unwrap(await deps.resolver.provider(p("/media")));
    unwrap(await media.remove(p("/media/docs/a.txt"), { recursive: false }));
    const result = await useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id);
    expect(!result.ok && result.error.code).toBe("NOT_FOUND");
  });
});

describe("jobs", () => {
  async function seeded(
    status: "running" | "interrupted" | "succeeded",
    ownerId = OWNER_IDENTITY.id,
    options: { readonly coordinator?: boolean } = {},
  ) {
    const { useCases, deps, pool, fakes } = setup(options);
    const plan = createPlan({
      id: "plan-1" as PlanId,
      title: "Copy",
      origin: { kind: "core" },
      operations: [{ type: "copy", from: p("/media/docs/a.txt"), to: p("/media/backup/a.txt") }],
      conflictPolicy: "ask",
    });
    const job = { ...createPlanJob({ id: "job-1" as JobId, ownerId, plan, now: 1 }), status };
    unwrap(await deps.jobs.save(job));
    return { useCases, deps, job, pool, fakes };
  }

  it("shows live progress and the pending question of a running job, and hides others' jobs", async () => {
    const { useCases, fakes, job } = await seeded("running");
    const question = {
      questionId: "q1",
      kind: "conflict",
      source: p("/media/docs/a.txt"),
      target: p("/media/backup/a.txt"),
    } as const;
    const live = { ...job, progress: { phase: "working", bytesDone: 7, itemsDone: 1 } } as const;
    fakes.scheduler.liveJobs.set(job.id, { job: live, question });
    expect(unwrap(await useCases.getJob.execute(OWNER_IDENTITY, job.id))).toEqual({ job: live, question });
    expect(unwrap(await useCases.listJobs.execute(OWNER_IDENTITY))).toHaveLength(1);
    expect(unwrap(await useCases.listJobs.execute(guest))).toHaveLength(0);
    const foreign = await useCases.getJob.execute(guest, job.id);
    expect(!foreign.ok && foreign.error.code).toBe("NOT_FOUND");
  });

  it("cancels and answers through the scheduler", async () => {
    const { useCases, fakes, job } = await seeded("running");
    unwrap(await useCases.cancelJob.execute(OWNER_IDENTITY, job.id));
    const answer = { questionId: "q", resolution: "overwrite", applyToAll: true } as const;
    unwrap(await useCases.answerJob.execute(OWNER_IDENTITY, job.id, answer));
    expect(fakes.scheduler.cancelled).toEqual([job.id]);
    expect(fakes.scheduler.answers).toEqual([{ id: job.id, answer }]);
    expect((await useCases.cancelJob.execute(guest, job.id)).ok).toBe(false);
  });

  it("resumes an interrupted job with the next attempt, unless it cannot be resumed", async () => {
    const { useCases, deps, job, pool } = await seeded("interrupted", OWNER_IDENTITY.id, {
      coordinator: true,
    });
    const resumed = unwrap(await useCases.resumeJob.execute(OWNER_IDENTITY, job.id));
    expect(resumed.job).toMatchObject({ status: "running", attempt: 2 });
    expect(pool.workers.map((worker) => worker.request.job.id)).toEqual([job.id]);
    unwrap(await deps.jobs.save({ ...job, notResumable: { reason: "stored in an unknown format" } }));
    const refused = await useCases.resumeJob.execute(OWNER_IDENTITY, job.id);
    expect(!refused.ok && refused.error.code).toBe("INVALID_TRANSITION");
    expect((await useCases.resumeJob.execute(guest, job.id)).ok).toBe(false);
  });

  it("removes finished and interrupted jobs with an event, but not active ones", async () => {
    const running = await seeded("running", OWNER_IDENTITY.id, { coordinator: true });
    const active = await running.useCases.discardJob.execute(OWNER_IDENTITY, running.job.id);
    expect(!active.ok && active.error.code).toBe("INVALID_TRANSITION");
    const interrupted = await seeded("interrupted", OWNER_IDENTITY.id, { coordinator: true });
    const foreign = await interrupted.useCases.discardJob.execute(guest, interrupted.job.id);
    expect(!foreign.ok && foreign.error.code).toBe("NOT_FOUND");
    unwrap(await interrupted.useCases.discardJob.execute(OWNER_IDENTITY, interrupted.job.id));
    expect((await interrupted.deps.jobs.get(interrupted.job.id)).ok).toBe(false);
    expect(interrupted.fakes.events.ofType("job.removed")).toEqual([
      { type: "job.removed", jobId: interrupted.job.id, ownerId: OWNER_IDENTITY.id },
    ]);
    expect(interrupted.fakes.events.ofType("job.updated")).toHaveLength(0);
    const finished = await seeded("succeeded", OWNER_IDENTITY.id, { coordinator: true });
    unwrap(await finished.useCases.discardJob.execute(OWNER_IDENTITY, finished.job.id));
    expect((await finished.deps.jobs.get(finished.job.id)).ok).toBe(false);
  });

  it("never runs a job removed while it was being resumed", async () => {
    const { useCases, deps, job, pool } = await seeded("interrupted", OWNER_IDENTITY.id, {
      coordinator: true,
    });
    const [discarded, resumed] = await Promise.all([
      useCases.discardJob.execute(OWNER_IDENTITY, job.id),
      useCases.resumeJob.execute(OWNER_IDENTITY, job.id),
    ]);
    // Exactly one wins; whichever it is, the stored state matches what the user was told.
    expect([discarded.ok, resumed.ok].filter(Boolean)).toHaveLength(1);
    const stored = await deps.jobs.get(job.id);
    if (discarded.ok) {
      expect(stored.ok).toBe(false);
      expect(pool.workers).toHaveLength(0);
    } else {
      expect(unwrap(stored).status).toBe("running");
      expect(pool.workers).toHaveLength(1);
    }
  });

  it("lists every unfinished job, however many finished jobs are newer", async () => {
    const { useCases, deps } = setup();
    const plan = createPlan({
      id: "plan-x" as PlanId,
      title: "Copy",
      origin: { kind: "core" },
      operations: [{ type: "copy", from: p("/media/docs/a.txt"), to: p("/media/backup/a.txt") }],
      conflictPolicy: "ask",
    });
    const make = (id: string, now: number) =>
      createPlanJob({ id: id as JobId, ownerId: OWNER_IDENTITY.id, plan, now });
    unwrap(await deps.jobs.save({ ...make("old-interrupted", 1), status: "interrupted" }));
    for (let index = 0; index < 501; index += 1) {
      unwrap(
        await deps.jobs.save({
          ...make(`done-${index}`, 10 + index),
          status: "succeeded",
          finishedAt: 10 + index,
        }),
      );
    }
    const listed = unwrap(await useCases.listJobs.execute(OWNER_IDENTITY)).map((view) => view.job.id);
    expect(listed).toHaveLength(501);
    expect(listed[0]).toBe("done-500");
    expect(listed.at(-1)).toBe("old-interrupted");
    const onlyInterrupted = unwrap(await useCases.listJobs.execute(OWNER_IDENTITY, ["interrupted"]));
    expect(onlyInterrupted.map((view) => view.job.id)).toEqual(["old-interrupted"]);
  });
});
