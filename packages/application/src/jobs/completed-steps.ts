import { type DomainError, type JobId, ok, type Result, type StepRef } from "@fdash-app/domain";
import type { JobRepository } from "../ports/job-repository.ts";
import type { CompletedStepSource } from "../ports/worker-pool.ts";

/** Refs read per page where the core walks all completed steps of a job itself (a retry). */
const WALK_PAGE_SIZE = 1000;

/** The completed steps of a first run: none. */
export const NO_COMPLETED_STEPS: CompletedStepSource = {
  page: async () => ok({ refs: [], more: false }),
};

/** The stored completed steps of a job, read page by page when a worker asks (F-07). */
export function storedCompletedSteps(jobs: JobRepository, jobId: JobId): CompletedStepSource {
  return { page: (request) => jobs.completedStepRefs(jobId, request) };
}

/**
 * Visits every completed step ref of a job, one page at a time, so the refs are never all in
 * memory at once.
 */
export async function forEachCompletedStepRef(
  jobs: JobRepository,
  jobId: JobId,
  visit: (ref: StepRef) => void,
): Promise<Result<void, DomainError>> {
  let after: StepRef | undefined;
  for (;;) {
    const page = await jobs.completedStepRefs(jobId, {
      limit: WALK_PAGE_SIZE,
      ...(after === undefined ? {} : { after }),
    });
    if (!page.ok) return page;
    for (const ref of page.value.refs) visit(ref);
    after = page.value.refs.at(-1);
    if (!page.value.more || after === undefined) return ok();
  }
}
