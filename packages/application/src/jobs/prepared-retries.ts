import type { Job } from "@fdash-app/domain";
import type { JobRepository } from "../ports/job-repository.ts";
import type { Logger } from "../ports/logger.ts";

const PREPARED = "The server stopped while this retry was prepared";

/** A retry as it is stored until it has every step of the failed job: one that cannot run. */
export function asPrepared(retry: Job): Job {
  return { ...retry, status: "interrupted", notResumable: { reason: PREPARED } };
}

/**
 * Ends the preparation of retries that a server stop cut off. The failed job is marked `retriedAs`
 * after every step was copied: with the mark the retry is queued, without it the retry is removed and
 * the failed job can be retried again. Neither stays as a job nobody can resume.
 */
export async function settlePreparedRetries({
  jobs,
  logger,
}: {
  readonly jobs: JobRepository;
  readonly logger: Logger;
}): Promise<void> {
  const interrupted = await jobs.list({ owner: "all", statuses: ["interrupted"] });
  if (!interrupted.ok) return;
  const prepared = interrupted.value.filter((job) => job.notResumable?.reason === PREPARED);
  if (prepared.length === 0) return;
  const failed = await jobs.list({ owner: "all", statuses: ["failed"] });
  if (!failed.ok) return;
  const marked = new Set(failed.value.map((job) => job.retriedAs));
  for (const job of prepared) {
    const { notResumable: _, ...retry } = job;
    const settled = marked.has(job.id)
      ? await jobs.save({ ...retry, status: "queued" })
      : await jobs.delete(job.id);
    if (!settled.ok) logger.warn("Cannot end a retry's preparation", { jobId: job.id, error: settled.error });
  }
}
