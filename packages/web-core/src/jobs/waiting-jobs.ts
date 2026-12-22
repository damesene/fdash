/**
 * Jobs waiting for Start (status `draft`, ADR-0027): clipboard drafts (Copy or Cut, brief 11.5)
 * and jobs a plugin's command created (a plan template, such as the zip plugin's "Unpack"). They
 * show alike, as "Not started" chips and rows with Start and Discard; Start runs any of them into
 * the folder of the active tab (`job.start`), Discard removes it (`job.discard`).
 */
import type { JobDto, JobLabelDto } from "@fdash-app/contracts";

export interface WaitingJob {
  readonly jobId: string;
  /** What it will do, as the core describes it (rendered by `job-label.ts`). */
  readonly label: JobLabelDto;
  readonly createdAt: number;
}

/** Every job waiting for Start, newest first. */
export function waitingJobs(jobs: readonly JobDto[]): readonly WaitingJob[] {
  return jobs
    .filter((job) => job.status === "draft")
    .map((job) => ({ jobId: job.id, label: job.label, createdAt: job.createdAt }))
    .sort((a, b) => b.createdAt - a.createdAt || (a.jobId < b.jobId ? -1 : 1));
}

/** Whether the job a button acts on (`targetJobId`) waits for Start. */
export function isWaitingJob(jobs: readonly JobDto[], jobId: string | undefined): boolean {
  return jobId !== undefined && jobs.some((job) => job.id === jobId && job.status === "draft");
}
