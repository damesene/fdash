import { type JobId, type JobStatus, ok } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { toJobDto } from "../mapping/dto-mappers.ts";
import { fromPathDto } from "../wire/path-dto.ts";
import { pathsFromDto } from "../wire/plan-dto.ts";

type JobRoutes =
  | "createDraft"
  | "addToDraft"
  | "pasteDraft"
  | "startDraft"
  | "listJobs"
  | "getJob"
  | "getJobReport"
  | "cancelJob"
  | "answerJob"
  | "resumeJob"
  | "retryJob"
  | "discardJob"
  | "clearFinishedJobs";

/** Jobs (brief 9) and clipboard drafts (brief 11.5), which are jobs too; clearing one is `discardJob`. */
export function jobHandlers({ core }: HandlerContext): Pick<JsonHandlers, JobRoutes> {
  const { useCases } = core;
  return {
    createDraft: async ({ identity, body }) => {
      const sources = pathsFromDto(body.sources);
      if (!sources.ok) return sources;
      const draft = await useCases.createDraft.execute(identity, { mode: body.kind, sources: sources.value });
      return draft.ok ? ok(toJobDto(draft.value)) : draft;
    },

    addToDraft: async ({ identity, params, body }) => {
      const sources = pathsFromDto(body.sources);
      if (!sources.ok) return sources;
      const draft = await useCases.addToDraft.execute(identity, params.id as JobId, sources.value);
      return draft.ok ? ok(toJobDto(draft.value)) : draft;
    },

    pasteDraft: async ({ identity, params, body }) => {
      const targetDir = fromPathDto(body.targetDir);
      if (!targetDir.ok) return targetDir;
      const job = await useCases.pasteDraft.execute(identity, params.id as JobId, {
        targetDir: targetDir.value,
        conflictPolicy: body.conflictPolicy,
      });
      return job.ok ? ok(toJobDto(job.value)) : job;
    },

    startDraft: async ({ identity, params, body }) => {
      const targetDir = fromPathDto(body.targetDir);
      if (!targetDir.ok) return targetDir;
      const job = await useCases.startDraft.execute(identity, params.id as JobId, {
        targetDir: targetDir.value,
        ...(body.conflictPolicy === undefined ? {} : { conflictPolicy: body.conflictPolicy }),
      });
      return job.ok ? ok(toJobDto(job.value)) : job;
    },

    listJobs: async ({ identity, query }) => {
      const statuses = query.status === undefined ? undefined : (query.status.split(",") as JobStatus[]);
      const jobs = await useCases.listJobs.execute(identity, statuses);
      return jobs.ok ? ok({ jobs: jobs.value.map(toJobDto) }) : jobs;
    },

    getJob: async ({ identity, params }) => {
      const job = await useCases.getJob.execute(identity, params.id as JobId);
      return job.ok ? ok(toJobDto(job.value)) : job;
    },

    getJobReport: async ({ identity, params }) => {
      const report = await useCases.getJobReport.execute(identity, params.id as JobId);
      if (!report.ok) return report;
      const { title, columns, rows } = report.value;
      return ok({
        ...(title === undefined ? {} : { title }),
        columns: columns.map((column) => ({ ...column })),
        rows: rows.map((row) => ({ ...row })),
      });
    },

    cancelJob: async ({ identity, params }) => {
      const job = await useCases.cancelJob.execute(identity, params.id as JobId);
      return job.ok ? ok(toJobDto(job.value)) : job;
    },

    answerJob: async ({ identity, params, body }) => {
      const job = await useCases.answerJob.execute(identity, params.id as JobId, body);
      return job.ok ? ok(toJobDto(job.value)) : job;
    },

    resumeJob: async ({ identity, params }) => {
      const job = await useCases.resumeJob.execute(identity, params.id as JobId);
      return job.ok ? ok(toJobDto(job.value)) : job;
    },

    retryJob: async ({ identity, params }) => {
      const job = await useCases.retryJob.execute(identity, params.id as JobId);
      return job.ok ? ok(toJobDto(job.value)) : job;
    },

    discardJob: async ({ identity, params }) => {
      const discarded = await useCases.discardJob.execute(identity, params.id as JobId);
      return discarded.ok ? ok(null) : discarded;
    },

    clearFinishedJobs: async ({ identity }) => {
      const removed = await useCases.clearFinishedJobs.execute(identity);
      return removed.ok ? ok({ removed: removed.value }) : removed;
    },
  };
}
