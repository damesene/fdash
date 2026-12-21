/**
 * Jobs waiting for Start (status `draft`, ADR-0027): clipboard drafts (Copy or Cut, brief 11.5)
 * and jobs a plugin's command created (a plan template, such as the zip plugin's "Unpack"). They
 * show alike, as "Not started" chips and rows with Start and Discard; Start runs any of them into
 * the folder of the active tab (`job.start`), Discard removes it (`job.discard`).
 */
import type { JobDto } from "@fdash/contracts";
import { type ClipboardDraft, clipboardDrafts } from "../clipboard/clipboard.ts";

export interface WaitingJob {
  readonly jobId: string;
  /** The core's label; a clipboard draft's label is made from `clipboard` by the app (translated). */
  readonly label: string;
  readonly createdAt: number;
  /** What a clipboard draft holds; absent for a plugin's waiting job. */
  readonly clipboard?: ClipboardDraft;
}

/** Every job waiting for Start, newest first. */
export function waitingJobs(jobs: readonly JobDto[]): readonly WaitingJob[] {
  const clipboard = new Map(clipboardDrafts(jobs).map((draft) => [draft.jobId, draft]));
  return jobs
    .filter((job) => job.status === "draft")
    .map((job) => {
      const draft = clipboard.get(job.id);
      return {
        jobId: job.id,
        label: job.label,
        createdAt: job.createdAt,
        ...(draft === undefined ? {} : { clipboard: draft }),
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt || (a.jobId < b.jobId ? -1 : 1));
}

/** Whether the job a button acts on (`targetJobId`) waits for Start. */
export function isWaitingJob(jobs: readonly JobDto[], jobId: string | undefined): boolean {
  return jobId !== undefined && jobs.some((job) => job.id === jobId && job.status === "draft");
}
