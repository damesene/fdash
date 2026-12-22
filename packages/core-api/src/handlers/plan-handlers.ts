import type { PlanRequest, UseCases } from "@fdash-app/application";
import {
  type DomainError,
  type EntryName,
  ok,
  type PlanId,
  type Result,
  type UserIdentity,
} from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { toJobDto } from "../mapping/dto-mappers.ts";
import { fromPathDto, fromSegmentDto } from "../wire/path-dto.ts";
import { pathsFromDto, planToDto } from "../wire/plan-dto.ts";

type PlanRoutes =
  | "transferPlan"
  | "mkdirPlan"
  | "foldersPlan"
  | "renamePlan"
  | "deletePlan"
  | "getPlan"
  | "discardPlan"
  | "submitJob";

/**
 * Plans (brief 9): built and kept on the server and submitted by id; the client can only leave
 * operations out.
 */
export function planHandlers({ core }: HandlerContext): Pick<JsonHandlers, PlanRoutes> {
  const { useCases } = core;
  const prepare = (identity: UserIdentity, request: Result<PlanRequest, DomainError>) =>
    preparePlan(useCases, identity, request);

  return {
    transferPlan: async ({ identity, body }) => {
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
    },

    mkdirPlan: async ({ identity, body }) => {
      const parent = fromPathDto(body.parent);
      if (!parent.ok) return parent;
      const name = fromSegmentDto(body.name);
      if (!name.ok) return name;
      return prepare(identity, ok({ kind: "mkdir", parent: parent.value, name: name.value }));
    },

    foldersPlan: async ({ identity, body }) => {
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
    },

    renamePlan: async ({ identity, body }) => {
      const path = fromPathDto(body.path);
      if (!path.ok) return path;
      const newName = fromSegmentDto(body.newName);
      if (!newName.ok) return newName;
      return prepare(identity, ok({ kind: "rename", path: path.value, newName: newName.value }));
    },

    deletePlan: async ({ identity, body }) => {
      const targets = pathsFromDto(body.paths);
      if (!targets.ok) return targets;
      return prepare(identity, ok({ kind: "delete", paths: targets.value }));
    },

    getPlan: async ({ identity, params }) => {
      const stored = await useCases.getPlan.execute(identity, params.id as PlanId);
      return stored.ok ? ok(planToDto(stored.value.plan, stored.value.expiresAt)) : stored;
    },

    discardPlan: async ({ identity, params }) => {
      const discarded = await useCases.discardPlan.execute(identity, params.id as PlanId);
      return discarded.ok ? ok(null) : discarded;
    },

    submitJob: async ({ identity, body }) => {
      const job = await useCases.submitPlan.execute(
        identity,
        body.planId as PlanId,
        body.excludedOperations ?? [],
      );
      return job.ok ? ok(toJobDto(job.value)) : job;
    },
  };
}

async function preparePlan(
  useCases: UseCases,
  identity: UserIdentity,
  request: Result<PlanRequest, DomainError>,
) {
  if (!request.ok) return request;
  const stored = await useCases.preparePlan.execute(identity, request.value);
  return stored.ok ? ok(planToDto(stored.value.plan, stored.value.expiresAt)) : stored;
}
