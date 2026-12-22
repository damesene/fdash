import type { JobView, RestartView } from "@fdash-app/application";
import type {
  DirectoryListingDto,
  EntryDto,
  JobDraftDto,
  JobDto,
  RestartStateDto,
  RootDto,
  UserDto,
} from "@fdash-app/contracts";
import {
  type DirectoryListing,
  displayName,
  type Entry,
  type JobDraft,
  type Root,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import {
  errorToDto,
  labelToDto,
  planToDto,
  progressToDto,
  questionToDto,
  resultToDto,
  toPathDto,
  toSegmentDto,
} from "../wire/index.ts";

/** Domain to wire mapping lives at the boundary (brief 4.1): contracts know nothing about the domain. */

export function toRootDto(root: Root): RootDto {
  return { path: toPathDto(root.path), label: root.label, capabilities: { ...root.capabilities } };
}

export function toUserDto(identity: UserIdentity): UserDto {
  return { id: identity.id, displayName: identity.displayName };
}

export function toEntryDto(entry: Entry): EntryDto {
  return {
    path: toPathDto(entry.path),
    displayName: displayName(entry.name),
    kind: entry.kind,
    ...(entry.size === undefined ? {} : { size: entry.size }),
    mtimeMs: entry.mtimeMs,
    ...(entry.mode === undefined ? {} : { mode: entry.mode }),
    isHidden: entry.isHidden,
    ...(entry.symlink === undefined
      ? {}
      : { symlink: entry.symlink.target === undefined ? {} : { target: toPathDto(entry.symlink.target) } }),
    ...(entry.childCount === undefined ? {} : { childCount: entry.childCount }),
  };
}

export function toListingDto(path: VfsPath, listing: DirectoryListing): DirectoryListingDto {
  return {
    path: toPathDto(path),
    entries: listing.entries.map(toEntryDto),
    complete: listing.complete,
    ...(listing.cursor === undefined ? {} : { cursor: listing.cursor }),
  };
}

/** What a job waiting for Start holds; a template's operation inputs (`input`) stay here. */
function draftToDto(draft: JobDraft): JobDraftDto {
  if (draft.kind === "transfer") {
    return { kind: "transfer", mode: draft.mode, sources: draft.sources.map(toPathDto) };
  }
  return {
    kind: "planTemplate",
    pluginId: draft.pluginId,
    pluginVersion: draft.pluginVersion,
    operations: draft.operations.map((operation) => ({
      operationId: operation.operationId,
      inputs: operation.inputs.map(toPathDto),
      declaredOutputs: operation.declaredOutputs.map((names) => names.map(toSegmentDto)),
    })),
    conflictPolicy: draft.conflictPolicy,
  };
}

/** A job as clients see it, with live progress and its pending question (HTTP and WebSocket). */
export function toJobDto(view: JobView): JobDto {
  const { job, question } = view;
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    label: labelToDto(job.label),
    ...(job.plan === undefined ? {} : { plan: planToDto(job.plan) }),
    ...(job.draft === undefined ? {} : { draft: draftToDto(job.draft) }),
    ...(job.task === undefined
      ? {}
      : {
          task: {
            pluginId: job.task.pluginId,
            taskName: job.task.taskName,
            pluginVersion: job.task.pluginVersion,
          },
        }),
    progress: progressToDto(job.progress),
    ...(job.result === undefined ? {} : { result: resultToDto(job.result) }),
    ...(job.error === undefined ? {} : { error: errorToDto(job.error) }),
    ...(question === undefined ? {} : { question: questionToDto(question) }),
    createdAt: job.createdAt,
    ...(job.startedAt === undefined ? {} : { startedAt: job.startedAt }),
    ...(job.finishedAt === undefined ? {} : { finishedAt: job.finishedAt }),
    attempt: job.attempt,
    ...(job.notResumable === undefined ? {} : { notResumable: { reason: job.notResumable.reason } }),
    ...(job.retriedAs === undefined ? {} : { retriedAs: job.retriedAs }),
    ...(view.holdReason === undefined ? {} : { holdReason: view.holdReason }),
  };
}

/** The restart state as clients see it (brief 11.11). */
export function restartToDto(view: RestartView): RestartStateDto {
  const common = {
    pendingChanges: view.pendingChanges,
    runningJobs: view.runningJobs,
    startId: view.startId,
  };
  switch (view.status) {
    case "idle":
      return { status: "idle", ...common };
    case "scheduled":
      return { status: "scheduled", mode: view.mode, requestedAt: view.requestedAt, ...common };
    case "restarting":
      return { status: "restarting", mode: view.mode, requestedAt: view.requestedAt, ...common };
  }
}
