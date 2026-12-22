import {
  createPlan,
  createPlanJob,
  type JobId,
  type JobStatus,
  OWNER_IDENTITY,
  type PlanId,
  type UserId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { ClearFinishedJobs } from "./job-control.ts";

const GUEST = "guest" as UserId;

function setup() {
  const clock = new FakeClock(1_000);
  const fakes = jobTestDeps(clock);
  const scheduler = new JobCoordinator({
    jobs: fakes.jobs,
    pool: new FakeWorkerPool(),
    events: fakes.events,
    clock,
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
  });
  const plan = createPlan({
    id: "plan-1" as PlanId,
    title: "Copy",
    origin: { kind: "core" },
    operations: [{ type: "copy", from: p("/media/a.txt"), to: p("/media/b/a.txt") }],
    conflictPolicy: "skip",
  });
  const seed = async (id: string, status: JobStatus, ownerId: UserId = OWNER_IDENTITY.id) =>
    unwrap(await fakes.jobs.save({ ...createPlanJob({ id: id as JobId, ownerId, plan, now: 1 }), status }));
  const deps = { jobs: fakes.jobs, scheduler, access: new FixedAccessPolicy("allow") };
  return { fakes, seed, deps };
}

async function ids(deps: ReturnType<typeof setup>["deps"]) {
  const all = unwrap(await deps.jobs.list({ owner: "all" }));
  return all.map((job) => job.id).sort();
}

describe("Clear finished", () => {
  it("removes the user's done and cancelled jobs with job.removed, and keeps every other job", async () => {
    const { fakes, seed, deps } = setup();
    await seed("done", "succeeded");
    await seed("cancelled", "cancelled");
    await seed("failed", "failed");
    await seed("interrupted", "interrupted");
    await seed("queued", "queued");
    await seed("draft", "draft");
    await seed("guest-done", "succeeded", GUEST);
    const removed = unwrap(await new ClearFinishedJobs(deps).execute(OWNER_IDENTITY));
    expect(removed).toBe(2);
    expect(await ids(deps)).toEqual(["draft", "failed", "guest-done", "interrupted", "queued"]);
    expect(
      fakes.events
        .ofType("job.removed")
        .map((event) => event.jobId)
        .sort(),
    ).toEqual(["cancelled", "done"]);
  });

  it("removes nothing more when repeated (idempotent)", async () => {
    const { seed, deps } = setup();
    await seed("done", "succeeded");
    const clear = new ClearFinishedJobs(deps);
    expect(unwrap(await clear.execute(OWNER_IDENTITY))).toBe(1);
    expect(unwrap(await clear.execute(OWNER_IDENTITY))).toBe(0);
  });

  it("leaves jobs the access policy refuses", async () => {
    const { seed, deps } = setup();
    await seed("done", "succeeded");
    const access = new FixedAccessPolicy("deny");
    expect(unwrap(await new ClearFinishedJobs({ ...deps, access }).execute(OWNER_IDENTITY))).toBe(0);
    expect(access.checks).toHaveLength(1);
    expect(await ids(deps)).toEqual(["done"]);
  });
});
