import {
  createPlan,
  createPlanJob,
  type JobId,
  OWNER_IDENTITY,
  type PlanId,
  parseEntryName,
  type UserIdentity,
  unwrap,
  VfsPath,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { createUseCases } from "./use-cases.ts";

const p = (text: string) => unwrap(VfsPath.parseText(text));
const name = (text: string) => unwrap(parseEntryName(text));
const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };

function setup() {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/docs/a.txt", "a")
    .seedFile("/docs/b.txt", "b")
    .seedDir("/backup");
  const archive = new InMemoryVfs({ rootId: "archive" as never, clock, capabilities: { writable: false } });
  const roots = new InMemoryRootRegistry([media, archive]);
  const deps = {
    ...jobTestDeps(clock),
    roots,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    access: new FixedAccessPolicy("allow"),
    settings: new InMemoryUserSettingsRepository(),
  };
  return { deps, useCases: createUseCases(deps), clock };
}

const copyRequest = {
  kind: "copy",
  sources: [p("media:/docs/a.txt"), p("media:/docs/b.txt")],
  targetDir: p("media:/backup"),
  conflictPolicy: "ask",
} as const;

describe("preparing plans", () => {
  it("builds, validates and keeps a copy plan with its expiry", async () => {
    const { useCases, clock } = setup();
    const stored = unwrap(await useCases.preparePlan.execute(OWNER_IDENTITY, copyRequest));
    expect(stored.plan.operations).toHaveLength(2);
    expect(stored.plan.operations[0]).toMatchObject({ type: "copy", to: p("media:/backup/a.txt") });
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
    expect(await code({ ...copyRequest, sources: [p("media:/docs/missing.txt")] })).toBe("NOT_FOUND");
    expect(
      await code({ ...copyRequest, sources: [p("media:/docs/a.txt")], targetDir: p("media:/docs/b.txt") }),
    ).toBe("NOT_A_DIRECTORY");
    expect(await code({ ...copyRequest, targetDir: p("archive:/") })).toBe("VALIDATION_ERROR");
    expect(await code({ ...copyRequest, sources: [p("media:/docs")], targetDir: p("media:/docs") })).toBe(
      "VALIDATION_ERROR",
    );
    expect(await code({ kind: "mkdir", parent: p("media:/docs"), name: name("new") })).toBe("ok");
    expect(await code({ kind: "rename", path: p("media:/docs/a.txt"), newName: name("c.txt") })).toBe("ok");
  });
});

describe("submitting plans", () => {
  it("queues a job named after the plan, once, even when submitted twice", async () => {
    const { useCases, deps } = setup();
    const stored = unwrap(await useCases.preparePlan.execute(OWNER_IDENTITY, copyRequest));
    const first = unwrap(await useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id));
    expect(first.job).toMatchObject({ id: stored.plan.id, status: "queued", ownerId: OWNER_IDENTITY.id });
    const second = unwrap(await useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id));
    expect(second.job.id).toBe(first.job.id);
    expect(deps.scheduler.submitted).toHaveLength(1);
    expect((await useCases.getPlan.execute(OWNER_IDENTITY, stored.plan.id)).ok).toBe(false);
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
    const media = unwrap(await deps.resolver.provider(p("media:/")));
    unwrap(await media.remove(p("media:/docs/a.txt"), { recursive: false }));
    const result = await useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id);
    expect(!result.ok && result.error.code).toBe("NOT_FOUND");
  });
});

describe("jobs", () => {
  async function seeded(status: "running" | "interrupted" | "succeeded", ownerId = OWNER_IDENTITY.id) {
    const { useCases, deps } = setup();
    const plan = createPlan({
      id: "plan-1" as PlanId,
      title: "Copy",
      origin: { kind: "core" },
      operations: [{ type: "copy", from: p("media:/docs/a.txt"), to: p("media:/backup/a.txt") }],
      conflictPolicy: "ask",
    });
    const job = { ...createPlanJob({ id: "job-1" as JobId, ownerId, plan, now: 1 }), status };
    unwrap(await deps.jobs.save(job));
    return { useCases, deps, job };
  }

  it("shows live progress and the pending question of a running job, and hides others' jobs", async () => {
    const { useCases, deps, job } = await seeded("running");
    const question = {
      questionId: "q1",
      kind: "conflict",
      source: p("media:/docs/a.txt"),
      target: p("media:/backup/a.txt"),
    } as const;
    const live = { ...job, progress: { phase: "working", bytesDone: 7, itemsDone: 1 } } as const;
    deps.scheduler.liveJobs.set(job.id, { job: live, question });
    expect(unwrap(await useCases.getJob.execute(OWNER_IDENTITY, job.id))).toEqual({ job: live, question });
    expect(unwrap(await useCases.listJobs.execute(OWNER_IDENTITY))).toHaveLength(1);
    expect(unwrap(await useCases.listJobs.execute(guest))).toHaveLength(0);
    const foreign = await useCases.getJob.execute(guest, job.id);
    expect(!foreign.ok && foreign.error.code).toBe("NOT_FOUND");
  });

  it("cancels and answers through the scheduler", async () => {
    const { useCases, deps, job } = await seeded("running");
    unwrap(await useCases.cancelJob.execute(OWNER_IDENTITY, job.id));
    const answer = { questionId: "q", resolution: "overwrite", applyToAll: true } as const;
    unwrap(await useCases.answerJob.execute(OWNER_IDENTITY, job.id, answer));
    expect(deps.scheduler.cancelled).toEqual([job.id]);
    expect(deps.scheduler.answers).toEqual([{ id: job.id, answer }]);
    expect((await useCases.cancelJob.execute(guest, job.id)).ok).toBe(false);
  });

  it("resumes an interrupted job with the next attempt, unless it cannot be resumed", async () => {
    const { useCases, deps, job } = await seeded("interrupted");
    const resumed = unwrap(await useCases.resumeJob.execute(OWNER_IDENTITY, job.id));
    expect(resumed.job).toMatchObject({ status: "queued", attempt: 2 });
    expect(deps.scheduler.submitted.map((item) => item.id)).toEqual([job.id]);
    unwrap(await deps.jobs.save({ ...job, notResumable: { reason: "stored in an unknown format" } }));
    const refused = await useCases.resumeJob.execute(OWNER_IDENTITY, job.id);
    expect(!refused.ok && refused.error.code).toBe("INVALID_TRANSITION");
  });

  it("removes finished and interrupted jobs, but not active ones", async () => {
    const running = await seeded("running");
    const active = await running.useCases.discardJob.execute(OWNER_IDENTITY, running.job.id);
    expect(!active.ok && active.error.code).toBe("INVALID_TRANSITION");
    const interrupted = await seeded("interrupted");
    unwrap(await interrupted.useCases.discardJob.execute(OWNER_IDENTITY, interrupted.job.id));
    expect(interrupted.deps.scheduler.cancelled).toEqual([interrupted.job.id]);
    expect((await interrupted.deps.jobs.get(interrupted.job.id)).ok).toBe(false);
    const finished = await seeded("succeeded");
    unwrap(await finished.useCases.discardJob.execute(OWNER_IDENTITY, finished.job.id));
    expect((await finished.deps.jobs.get(finished.job.id)).ok).toBe(false);
  });
});
