import {
  createPlan,
  createPlanJob,
  domainError,
  type Job,
  type JobId,
  type JobStatus,
  OWNER_USER_ID,
  type PlanId,
  unwrap,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import { InMemoryPlanStore } from "../testing/in-memory-plan-store.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { JobCoordinator } from "./job-coordinator.ts";
import { Maintenance } from "./maintenance.ts";

const DAY = 24 * 60 * 60 * 1000;
const plan = (id: string) =>
  createPlan({
    id: id as PlanId,
    title: "Test",
    origin: { kind: "core" },
    operations: [],
    conflictPolicy: "ask",
  });

describe("Maintenance", () => {
  it("removes expired plans, old finished jobs and old drafts, never unfinished jobs", async () => {
    const clock = new FakeClock(100 * DAY);
    const plans = new InMemoryPlanStore(clock, 1000);
    const jobs = new InMemoryJobRepository();
    const events = new RecordingEventPublisher();
    const coordinator = new JobCoordinator({
      jobs,
      pool: new FakeWorkerPool(),
      events,
      clock,
      logger: new RecordingLogger(),
      limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
    });
    const maintenance = new Maintenance({
      plans,
      jobs,
      scheduler: coordinator,
      clock,
      logger: new RecordingLogger(),
      jobRetentionMs: 30 * DAY,
      draftExpiryMs: DAY,
    });
    await plans.put(plan("old-plan"), OWNER_USER_ID);
    const longAgo = 10 * DAY;
    const seed = async (id: string, status: JobStatus, extra: Partial<Job> = {}) => {
      const base = createPlanJob({ id: id as JobId, ownerId: OWNER_USER_ID, plan: plan(id), now: longAgo });
      unwrap(await jobs.save({ ...base, status, ...extra }));
    };
    await seed("old-succeeded", "succeeded", { finishedAt: longAgo });
    await seed("old-failed", "failed", { finishedAt: longAgo, error: domainError("IO_ERROR", "x") });
    await seed("old-cancelled", "cancelled", { finishedAt: longAgo });
    await seed("recent-succeeded", "succeeded", { finishedAt: 99 * DAY });
    const { plan: _plan, ...noPlan } = createPlanJob({
      id: "x" as JobId,
      ownerId: OWNER_USER_ID,
      plan: plan("x"),
      now: longAgo,
    });
    const draft = (id: string, createdAt: number): Job => ({
      ...noPlan,
      id: id as JobId,
      status: "draft",
      createdAt,
      draft: { kind: "transfer", mode: "copy", sources: [] },
    });
    unwrap(await jobs.save(draft("old-draft", longAgo)));
    unwrap(await jobs.save(draft("recent-draft", 100 * DAY - 1000)));
    for (const status of ["queued", "running", "waitingInput", "cancelling", "interrupted"] as const) {
      await seed(`old-${status}`, status, { startedAt: longAgo });
    }
    clock.advance(2000);
    await plans.put(plan("fresh-plan"), OWNER_USER_ID);
    const report = await maintenance.run();
    expect(report).toEqual({ expiredPlans: 1, prunedJobs: 3, expiredDrafts: 1 });
    // Open clients drop the expired draft from their clipboard bar at once.
    expect(events.ofType("job.removed")).toEqual([
      { type: "job.removed", jobId: "old-draft", ownerId: OWNER_USER_ID },
    ]);
    const left = unwrap(await jobs.list({ owner: "all" })).map((job) => job.id as string);
    expect(left.sort()).toEqual(
      [
        "old-cancelling",
        "old-interrupted",
        "old-queued",
        "old-running",
        "old-waitingInput",
        "recent-draft",
        "recent-succeeded",
      ].sort(),
    );
    expect((await plans.get("fresh-plan" as PlanId, OWNER_USER_ID)).ok).toBe(true);
  });
});
