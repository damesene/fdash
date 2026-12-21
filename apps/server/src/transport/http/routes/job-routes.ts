import { fromPathDto, fromSegmentDto, pathsFromDto, planToDto } from "@fdash/adapters-node";
import type { PlanRequest } from "@fdash/application";
import { routes } from "@fdash/contracts";
import {
  type DomainError,
  type EntryName,
  type JobId,
  type JobStatus,
  ok,
  type PlanId,
  type Result,
} from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { toJobDto } from "../mappers.ts";
import { type HttpContext, registerRoute } from "../register-route.ts";

/**
 * Plans and jobs (brief 9): plans are built and kept on the server and submitted by id; the client
 * can only leave operations out. Clipboard drafts (brief 11.5) are jobs too; clearing one is
 * `DELETE /jobs/:id`.
 */
export function registerJobRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;

  const prepare = async (
    identity: Parameters<typeof useCases.preparePlan.execute>[0],
    request: Result<PlanRequest, DomainError>,
  ) => {
    if (!request.ok) return request;
    const stored = await useCases.preparePlan.execute(identity, request.value);
    return stored.ok ? ok(planToDto(stored.value.plan, stored.value.expiresAt)) : stored;
  };

  registerRoute(app, context, routes.transferPlan, async ({ identity, body }) => {
    const sources = pathsFromDto(body.sources);
    if (!sources.ok) return sources;
    const targetDir = fromPathDto(body.targetDir);
    if (!targetDir.ok) return targetDir;
    return prepare(
      identity,
      ok({
        kind: body.kind,
        sources: sources.value,
        targetDir: targetDir.value,
        conflictPolicy: body.conflictPolicy,
      }),
    );
  });

  registerRoute(app, context, routes.mkdirPlan, async ({ identity, body }) => {
    const parent = fromPathDto(body.parent);
    if (!parent.ok) return parent;
    const name = fromSegmentDto(body.name);
    if (!name.ok) return name;
    return prepare(identity, ok({ kind: "mkdir", parent: parent.value, name: name.value }));
  });

  registerRoute(app, context, routes.foldersPlan, async ({ identity, body }) => {
    const parent = fromPathDto(body.parent);
    if (!parent.ok) return parent;
    const folders: EntryName[][] = [];
    for (const segments of body.folders) {
      const names: EntryName[] = [];
      for (const segment of segments) {
        const name = fromSegmentDto(segment);
        if (!name.ok) return name;
        names.push(name.value);
      }
      folders.push(names);
    }
    return prepare(identity, ok({ kind: "folders", parent: parent.value, folders }));
  });

  registerRoute(app, context, routes.renamePlan, async ({ identity, body }) => {
    const path = fromPathDto(body.path);
    if (!path.ok) return path;
    const newName = fromSegmentDto(body.newName);
    if (!newName.ok) return newName;
    return prepare(identity, ok({ kind: "rename", path: path.value, newName: newName.value }));
  });

  registerRoute(app, context, routes.deletePlan, async ({ identity, body }) => {
    const targets = pathsFromDto(body.paths);
    if (!targets.ok) return targets;
    return prepare(identity, ok({ kind: "delete", paths: targets.value }));
  });

  registerRoute(app, context, routes.getPlan, async ({ identity, params }) => {
    const stored = await useCases.getPlan.execute(identity, params.id as PlanId);
    return stored.ok ? ok(planToDto(stored.value.plan, stored.value.expiresAt)) : stored;
  });

  registerRoute(app, context, routes.discardPlan, async ({ identity, params }) => {
    const discarded = await useCases.discardPlan.execute(identity, params.id as PlanId);
    return discarded.ok ? ok(null) : discarded;
  });

  registerRoute(app, context, routes.submitJob, async ({ identity, body }) => {
    const job = await useCases.submitPlan.execute(
      identity,
      body.planId as PlanId,
      body.excludedOperations ?? [],
    );
    return job.ok ? ok(toJobDto(job.value)) : job;
  });

  registerRoute(app, context, routes.createDraft, async ({ identity, body }) => {
    const sources = pathsFromDto(body.sources);
    if (!sources.ok) return sources;
    const draft = await useCases.createDraft.execute(identity, { mode: body.kind, sources: sources.value });
    return draft.ok ? ok(toJobDto(draft.value)) : draft;
  });

  registerRoute(app, context, routes.addToDraft, async ({ identity, params, body }) => {
    const sources = pathsFromDto(body.sources);
    if (!sources.ok) return sources;
    const draft = await useCases.addToDraft.execute(identity, params.id as JobId, sources.value);
    return draft.ok ? ok(toJobDto(draft.value)) : draft;
  });

  registerRoute(app, context, routes.pasteDraft, async ({ identity, params, body }) => {
    const targetDir = fromPathDto(body.targetDir);
    if (!targetDir.ok) return targetDir;
    const job = await useCases.pasteDraft.execute(identity, params.id as JobId, {
      targetDir: targetDir.value,
      conflictPolicy: body.conflictPolicy,
    });
    return job.ok ? ok(toJobDto(job.value)) : job;
  });

  registerRoute(app, context, routes.startDraft, async ({ identity, params, body }) => {
    const targetDir = fromPathDto(body.targetDir);
    if (!targetDir.ok) return targetDir;
    const job = await useCases.startDraft.execute(identity, params.id as JobId, {
      targetDir: targetDir.value,
      ...(body.conflictPolicy === undefined ? {} : { conflictPolicy: body.conflictPolicy }),
    });
    return job.ok ? ok(toJobDto(job.value)) : job;
  });

  registerRoute(app, context, routes.listJobs, async ({ identity, query }) => {
    const statuses = query.status === undefined ? undefined : (query.status.split(",") as JobStatus[]);
    const jobs = await useCases.listJobs.execute(identity, statuses);
    return jobs.ok ? ok({ jobs: jobs.value.map(toJobDto) }) : jobs;
  });

  registerRoute(app, context, routes.getJob, async ({ identity, params }) => {
    const job = await useCases.getJob.execute(identity, params.id as JobId);
    return job.ok ? ok(toJobDto(job.value)) : job;
  });

  registerRoute(app, context, routes.getJobReport, async ({ identity, params }) => {
    const report = await useCases.getJobReport.execute(identity, params.id as JobId);
    if (!report.ok) return report;
    const { title, columns, rows } = report.value;
    return ok({
      ...(title === undefined ? {} : { title }),
      columns: columns.map((column) => ({ ...column })),
      rows: rows.map((row) => ({ ...row })),
    });
  });

  registerRoute(app, context, routes.cancelJob, async ({ identity, params }) => {
    const job = await useCases.cancelJob.execute(identity, params.id as JobId);
    return job.ok ? ok(toJobDto(job.value)) : job;
  });

  registerRoute(app, context, routes.answerJob, async ({ identity, params, body }) => {
    const job = await useCases.answerJob.execute(identity, params.id as JobId, body);
    return job.ok ? ok(toJobDto(job.value)) : job;
  });

  registerRoute(app, context, routes.resumeJob, async ({ identity, params }) => {
    const job = await useCases.resumeJob.execute(identity, params.id as JobId);
    return job.ok ? ok(toJobDto(job.value)) : job;
  });

  registerRoute(app, context, routes.retryJob, async ({ identity, params }) => {
    const job = await useCases.retryJob.execute(identity, params.id as JobId);
    return job.ok ? ok(toJobDto(job.value)) : job;
  });

  registerRoute(app, context, routes.discardJob, async ({ identity, params }) => {
    const discarded = await useCases.discardJob.execute(identity, params.id as JobId);
    return discarded.ok ? ok(null) : discarded;
  });

  registerRoute(app, context, routes.clearFinishedJobs, async ({ identity }) => {
    const removed = await useCases.clearFinishedJobs.execute(identity);
    return removed.ok ? ok({ removed: removed.value }) : removed;
  });
}
