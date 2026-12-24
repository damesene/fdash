import { mkdir } from "node:fs/promises";
import { expectSameFolder } from "../disk-checks.ts";
import { removePath, writeFolder } from "../fixtures.ts";
import { diskPath, FIXTURES, type Scenario, vfsPath } from "../scenario.ts";

/** Requests in flight while the jobs are submitted (a busy client, not a flood). */
const SUBMIT_PARALLEL = 8;

/**
 * Many small jobs at once: one copy job per file (1 KiB each), submitted as fast as a client with
 * 8 requests in flight can, then waited for. Measures job throughput and the event rate the core
 * sustains while its queue is full.
 */
export const manyJobsScenario: Scenario = {
  id: "many-jobs",
  title: "200 small copy jobs queued at once",
  heavy: true,
  units: { ms: "ms", submitMs: "ms", jobsPerSecond: "1/s", eventsPerSecond: "1/s" },
  parameters: (sizes) => ({
    jobs: sizes.manyJobs,
    fileBytes: sizes.smallFileBytes,
    submitParallel: SUBMIT_PARALLEL,
  }),
  prepare: (context) =>
    writeFolder(
      diskPath(context.roots.a, FIXTURES.jobSources),
      context.sizes.manyJobs,
      context.sizes.smallFileBytes,
      context.pattern,
    ),
  async before(context, repetition) {
    const dir = diskPath(context.roots.a, FIXTURES.work, `jobs-${repetition}`);
    await removePath(dir);
    await mkdir(dir, { recursive: true });
  },
  async run(context, repetition) {
    const count = context.sizes.manyJobs;
    const target = vfsPath(context.roots.a, FIXTURES.work, `jobs-${repetition}`);
    const eventsBefore = context.events.report().count;
    const started = performance.now();
    const jobIds: string[] = [];
    let next = 0;
    const submitter = async (): Promise<void> => {
      while (next < count) {
        const index = next;
        next += 1;
        const plan = await context.api.call("transferPlan", {
          body: {
            kind: "copy",
            sources: [vfsPath(context.roots.a, FIXTURES.jobSources, `file-${index}.txt`)],
            targetDir: target,
            conflictPolicy: "overwrite",
          },
        });
        const job = await context.api.call("submitJob", { body: { planId: plan.id } });
        jobIds.push(job.id);
      }
    };
    await Promise.all(Array.from({ length: Math.min(SUBMIT_PARALLEL, count) }, submitter));
    const submitMs = performance.now() - started;
    await Promise.all(jobIds.map((id) => context.events.waitForJob(id, context.jobTimeoutMs)));
    const ms = performance.now() - started;
    const events = context.events.report().count - eventsBefore;
    return {
      ms,
      submitMs,
      jobsPerSecond: count / (ms / 1000),
      eventsPerSecond: events / (ms / 1000),
    };
  },
  check: (context, repetition) =>
    expectSameFolder(
      diskPath(context.roots.a, FIXTURES.jobSources),
      diskPath(context.roots.a, FIXTURES.work, `jobs-${repetition}`),
    ),
  after: (context) => removePath(diskPath(context.roots.a, FIXTURES.work)),
  cleanup: (context) => removePath(diskPath(context.roots.a, FIXTURES.work)),
};
