import {
  createDownloadJob,
  createPlan,
  createPlanJob,
  createUploadJob,
  domainError,
  type Job,
  type JobId,
  type JobStatus,
  OWNER_USER_ID,
  type PlanId,
  parseEntryName,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import { InMemoryPlanStore } from "../testing/in-memory-plan-store.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { JobCoordinator } from "./job-coordinator.ts";
import { Maintenance, UPLOAD_IDLE_MS } from "./maintenance.ts";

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
  it("removes expired plans, old finished jobs and old drafts, fails stalled uploads, never unfinished jobs", async () => {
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
      uploads: coordinator.uploads,
      downloads: coordinator.downloads,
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
    // An upload whose browser sent nothing more for too long fails; a fresh one runs on.
    const upload = (id: string) => {
      const run = {
        target: unwrap(VfsPath.parseText("/media")),
        files: [{ path: [unwrap(parseEntryName(`${id}.txt`))], size: 1 }],
        folders: [],
        conflictPolicy: "ask" as const,
      };
      const job = unwrap(createUploadJob({ id: id as JobId, ownerId: OWNER_USER_ID, run, now: clock.now() }));
      return coordinator.uploads.startUpload(job, run);
    };
    // A download its browser never fetched fails; a fresh one waits on.
    const download = (id: string) => {
      const run = {
        pluginId: "archive-zip",
        operationId: "pack",
        sources: [unwrap(VfsPath.parseText("/media/photos"))],
        fileName: unwrap(parseEntryName("photos.zip")),
        mime: "application/zip",
      };
      const job = unwrap(
        createDownloadJob({ id: id as JobId, ownerId: OWNER_USER_ID, run, now: clock.now() }),
      );
      return coordinator.downloads.createDownload(job, run);
    };
    unwrap(await upload("stalled-upload"));
    unwrap(await download("unclaimed-download"));
    clock.advance(UPLOAD_IDLE_MS);
    unwrap(await upload("fresh-upload"));
    unwrap(await download("fresh-download"));
    clock.advance(2000);
    await plans.put(plan("fresh-plan"), OWNER_USER_ID);
    const report = await maintenance.run();
    expect(report).toEqual({
      expiredPlans: 1,
      prunedJobs: 3,
      expiredDrafts: 1,
      stalledUploads: 1,
      unclaimedDownloads: 1,
    });
    expect(unwrap(await jobs.get("unclaimed-download" as JobId))).toMatchObject({
      status: "failed",
      error: { code: "DOWNLOAD_INTERRUPTED", details: { reason: "notFetched" } },
    });
    expect(unwrap(await jobs.get("fresh-download" as JobId)).status).toBe("queued");
    expect(unwrap(await jobs.get("stalled-upload" as JobId))).toMatchObject({
      status: "failed",
      error: { code: "UPLOAD_INTERRUPTED", details: { reason: "stalled" } },
    });
    expect(unwrap(await jobs.get("fresh-upload" as JobId)).status).toBe("running");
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
        "stalled-upload",
        "unclaimed-download",
        "fresh-download",
        "fresh-upload",
      ].sort(),
    );
    expect((await plans.get("fresh-plan" as PlanId, OWNER_USER_ID)).ok).toBe(true);
  });
});
