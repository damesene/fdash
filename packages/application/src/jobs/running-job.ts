import type { Job } from "@fdash/domain";
import type { JobQuestion } from "../jobs.ts";
import type { Clock } from "../ports/clock.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { Logger } from "../ports/logger.ts";
import type { WorkerEvent, WorkerHandle } from "../ports/worker-pool.ts";
import { type Lane, settle } from "./job-rules.ts";
import type { JobSaver } from "./job-saver.ts";

/** A job the `JobCoordinator` runs: its slot, its worker and what the worker reported so far. */
export interface RunningJob {
  job: Job;
  readonly lane: Lane;
  readonly roots: ReadonlySet<string>;
  handle: WorkerHandle | undefined;
  question: JobQuestion | undefined;
  result: Extract<WorkerEvent, { type: "result" }> | undefined;
}

export interface WorkerEventDeps {
  readonly jobs: JobRepository;
  readonly events: EventPublisher;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Applies one worker event other than `exited` to a running job: progress is published, finished
 * steps and log lines are recorded, a question moves the job to `waitingInput`, and the result is
 * kept until the worker exits.
 */
export async function applyWorkerEvent(
  running: RunningJob,
  event: Exclude<WorkerEvent, { type: "exited" }>,
  deps: WorkerEventDeps,
  saver: JobSaver,
): Promise<void> {
  const { job } = running;
  const id = job.id;
  switch (event.type) {
    case "progress":
      running.job = { ...job, progress: event.progress };
      deps.events.publish({
        type: "job.progress",
        jobId: id,
        ownerId: job.ownerId,
        progress: event.progress,
      });
      return;
    case "stepStarted":
      return;
    case "stepsDone": {
      const saved = await deps.jobs.saveSteps(id, event.steps);
      if (!saved.ok) deps.logger.error("Cannot record job steps", { jobId: id, error: saved.error });
      return;
    }
    case "log": {
      const saved = await deps.jobs.appendLogs(id, [event.entry]);
      if (!saved.ok) deps.logger.warn("Cannot record a job log line", { jobId: id });
      return;
    }
    case "question": {
      if (job.status !== "running") return;
      const next = settle(job, "waitingInput", deps.clock.now());
      if (!next.ok) {
        deps.logger.error("A job cannot change its status", { jobId: id, error: next.error });
        return;
      }
      // The worker waits for an answer whether or not the status is saved (R-B3): an unsaved
      // `waitingInput` is kept in memory and published like any other unsaved status, so the
      // question reaches the user and the answer (which saves `running`) lets the job go on.
      const saved = await saver.save(next.value);
      if (!saved.ok) deps.events.publish({ type: "job.updated", job: next.value });
      running.job = next.value;
      running.question = event.question;
      deps.events.publish({
        type: "job.question",
        jobId: id,
        ownerId: job.ownerId,
        question: event.question,
      });
      return;
    }
    case "result":
      running.result = event;
      return;
  }
}
