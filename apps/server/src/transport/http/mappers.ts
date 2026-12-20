import { errorToDto, planToDto, progressToDto, questionToDto, toPathDto } from "@fdash/adapters-node";
import type { JobView } from "@fdash/application";
import type { DirectoryListingDto, EntryDto, JobDto, RootDto, UserDto } from "@fdash/contracts";
import {
  type DirectoryListing,
  displayName,
  type Entry,
  type Root,
  type UserIdentity,
  type VfsPath,
} from "@fdash/domain";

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

/** A job as clients see it, with live progress and its pending question (HTTP and WebSocket). */
export function toJobDto(view: JobView): JobDto {
  const { job, question } = view;
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    label: job.label,
    ...(job.plan === undefined ? {} : { plan: planToDto(job.plan) }),
    ...(job.draft === undefined
      ? {}
      : { draft: { mode: job.draft.mode, sources: job.draft.sources.map(toPathDto) } }),
    ...(job.task === undefined ? {} : { task: { pluginId: job.task.pluginId, taskName: job.task.taskName } }),
    progress: progressToDto(job.progress),
    ...(job.result === undefined
      ? {}
      : {
          result: {
            ...(job.result.planId === undefined ? {} : { planId: job.result.planId }),
            ...(job.result.itemsSkipped === undefined ? {} : { itemsSkipped: job.result.itemsSkipped }),
            ...(job.result.warnings === undefined ? {} : { warnings: [...job.result.warnings] }),
          },
        }),
    ...(job.error === undefined ? {} : { error: errorToDto(job.error) }),
    ...(question === undefined ? {} : { question: questionToDto(question) }),
    createdAt: job.createdAt,
    ...(job.startedAt === undefined ? {} : { startedAt: job.startedAt }),
    ...(job.finishedAt === undefined ? {} : { finishedAt: job.finishedAt }),
    attempt: job.attempt,
    ...(job.notResumable === undefined ? {} : { notResumable: { reason: job.notResumable.reason } }),
  };
}
