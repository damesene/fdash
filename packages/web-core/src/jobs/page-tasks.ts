/**
 * Tasks that a plugin's page starts (ADR-0045). They are part of the page's work, not of the user's list of
 * done things: such a job shows on the jobs bar while it runs and stays in the list only when it failed, or
 * when it left a plan or a report nobody has looked at. A task changes no files; the job of the plan it
 * proposes is an ordinary one and is never left out.
 */
import type { JobDto } from "@fdash-app/contracts";

/** A page's task that ended well and left nothing to look at (the core removes it some minutes later). */
function isSpent(job: JobDto): boolean {
  if (job.task?.quiet !== true || (job.status !== "succeeded" && job.status !== "cancelled")) return false;
  return job.result?.planId === undefined && job.result?.report === undefined;
}

/** The jobs the user sees, everywhere in the app; the same array when none is left out. */
export function listedJobs(jobs: readonly JobDto[]): readonly JobDto[] {
  return jobs.some(isSpent) ? jobs.filter((job) => !isSpent(job)) : jobs;
}

/** What to do about the tasks this window's pages started. */
export interface PageTaskStep {
  /** The plan to preview now; at most one at a time. */
  readonly preview?: { readonly jobId: string; readonly planId: string };
  /** Tasks nothing more is to be done about. */
  readonly settled: readonly string[];
}

/**
 * The plan of a page's task opens its preview as soon as the task ended (`started`: job id to the tab of its
 * page), while the user is in that page (`isAttended`) and no preview is open or opening. Any other plan waits
 * on its job's card, as any plugin's plan does: it never opens over what the user does now, nor in the place of
 * a preview they have just answered.
 */
export function pageTaskStep(
  jobs: readonly JobDto[],
  started: ReadonlyMap<string, string>,
  isAttended: (tabId: string) => boolean,
): PageTaskStep {
  const settled: string[] = [];
  let preview: PageTaskStep["preview"];
  for (const [jobId, tabId] of started) {
    const job = jobs.find((known) => known.id === jobId);
    if (job === undefined || !ENDED.has(job.status)) continue;
    settled.push(jobId);
    const planId = job.status === "succeeded" ? job.result?.planId : undefined;
    if (preview === undefined && planId !== undefined && isAttended(tabId)) preview = { jobId, planId };
  }
  return preview === undefined ? { settled } : { preview, settled };
}

const ENDED: ReadonlySet<JobDto["status"]> = new Set(["succeeded", "failed", "cancelled", "interrupted"]);
