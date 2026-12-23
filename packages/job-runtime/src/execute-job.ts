import type { Clock, OutgoingBinaryStream, RootRegistry } from "@fdash-app/application";
import type { WorkerJob, WorkerToSupervisor } from "@fdash-app/contracts";
import { progressToDto } from "@fdash-app/core-api/wire";
import type { RecordedOutcome, StepRef } from "@fdash-app/domain";
import { runCleanupJob } from "./cleanup-job.ts";
import { runDownloadJob } from "./download-job.ts";
import type { ExecutionOutcome, ExecutionReporter } from "./executor/types.ts";
import { runPlanJob } from "./plan-job.ts";
import type { SandboxEnvironment } from "./plugin-sandbox/plan-sandboxes.ts";
import type { TakeStream } from "./write-file-contents.ts";

/** What running a cleanup, download or plan job needs from its worker. */
export interface JobExecution {
  readonly roots: RootRegistry;
  /** What earlier attempts recorded (a resumed plan job). */
  readonly recordedSteps: ReadonlyMap<StepRef, RecordedOutcome>;
  readonly signal: AbortSignal;
  readonly clock: Clock;
  readonly send: (message: WorkerToSupervisor) => void;
  readonly reporter: ExecutionReporter;
  /** How plugin sandboxes start; `undefined` when the worker cannot start processes. */
  readonly sandboxes: Omit<SandboxEnvironment, "signal"> | undefined;
  /** Opens a binary stream to the supervisor (a download's file). */
  readonly openStream: () => OutgoingBinaryStream;
  /** Claims a binary stream of the supervisor (a plan's `writeFile` contents, P-13). */
  readonly takeStream: TakeStream;
}

/**
 * Runs a job that ends with a result message: a cleanup of interrupted jobs' partial files, a
 * download (its file streamed to the supervisor, announced by a `download` message, ADR-0033) or a
 * plan. Plugin tasks run on their own (`pluginTaskResult`).
 */
export function executeJob(
  job: Exclude<WorkerJob, { kind: "pluginTask" }>,
  execution: JobExecution,
): Promise<ExecutionOutcome> {
  const { roots, signal, clock, send, sandboxes } = execution;
  switch (job.kind) {
    case "cleanup":
      return runCleanupJob(job, roots, signal, (interruptedJobId, removed) =>
        send({
          type: "log",
          level: "info",
          message: "Removed partial files of an interrupted job",
          fields: { interruptedJobId, removed },
        }),
      );
    case "download":
      return runDownloadJob(job, {
        roots,
        signal,
        clock,
        progress: (progress) => send({ type: "progress", progress: progressToDto(progress) }),
        sandboxes,
        openDownload: () => {
          const stream = execution.openStream();
          send({ type: "download", stream: stream.id });
          return stream;
        },
      });
    case "plan":
      return runPlanJob(job, {
        roots,
        recordedSteps: execution.recordedSteps,
        signal,
        reporter: execution.reporter,
        clock,
        sandboxes,
        takeStream: execution.takeStream,
      });
  }
}
