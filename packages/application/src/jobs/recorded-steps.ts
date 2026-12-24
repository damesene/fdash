import {
  type DomainError,
  type JobId,
  ok,
  type RecordedStep,
  type Result,
  type StepRef,
} from "@fdash-app/domain";
import type { JobRepository } from "../ports/job-repository.ts";
import type { RecordedStepSource } from "../ports/worker-pool.ts";

/** Steps read per page where the core walks recorded steps of a job itself (a retry). */
const WALK_PAGE_SIZE = 1000;

/** The recorded steps of a first run: none. */
export const NO_RECORDED_STEPS: RecordedStepSource = {
  page: async () => ok({ steps: [], more: false }),
};

/** The stored steps of a job, read page by page when a worker asks (F-07). */
export function storedSteps(jobs: JobRepository, jobId: JobId): RecordedStepSource {
  return { page: (request) => jobs.recordedSteps(jobId, request) };
}

/** Visits what is recorded of a job's whole operations, one page at a time. */
export async function forEachRecordedOperation(
  jobs: JobRepository,
  jobId: JobId,
  visit: (step: RecordedStep) => void,
): Promise<Result<void, DomainError>> {
  let after: StepRef | undefined;
  for (;;) {
    const page = await jobs.recordedSteps(jobId, {
      limit: WALK_PAGE_SIZE,
      wholeOperations: true,
      ...(after === undefined ? {} : { after }),
    });
    if (!page.ok) return page;
    for (const step of page.value.steps) visit(step);
    after = page.value.steps.at(-1)?.ref;
    if (!page.value.more || after === undefined) return ok();
  }
}
