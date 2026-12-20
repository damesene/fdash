import type {
  DomainError,
  Job,
  JobProgress,
  JobResult,
  JobStep,
  Result,
  StepRef,
  VfsPath,
} from "@fdash/domain";
import type { JobAnswer, JobQuestion } from "../jobs.ts";
import type { JobLogEntry } from "./job-repository.ts";

/** Why a worker process ended. */
export type WorkerExitReason =
  /** The worker sent its result and exited. */
  | "completed"
  /** It exited without a result (non-zero exit, signal, out of memory). */
  | "crashed"
  /** No heartbeat within the configured timeout; the pool killed it. */
  | "unresponsive"
  /** It did not stop within the grace period after a cancel request; the pool killed it. */
  | "killedAfterCancel"
  /** It sent an invalid message; the pool killed it. */
  | "protocolError";

/** Everything a worker reports, already validated and mapped to core types by the adapter. */
export type WorkerEvent =
  | { readonly type: "progress"; readonly progress: JobProgress }
  | { readonly type: "stepStarted"; readonly ref: StepRef; readonly current?: VfsPath }
  | { readonly type: "stepsDone"; readonly steps: readonly JobStep[] }
  | { readonly type: "question"; readonly question: JobQuestion }
  | { readonly type: "log"; readonly entry: JobLogEntry }
  | {
      readonly type: "result";
      readonly status: "succeeded" | "failed" | "cancelled";
      readonly result?: JobResult;
      readonly error?: DomainError;
    }
  /** Always the last event of a worker. */
  | {
      readonly type: "exited";
      readonly reason: WorkerExitReason;
      readonly exitCode: number | null;
      readonly signal: string | null;
    };

export interface WorkerStartRequest {
  readonly job: Job;
  /** Steps completed in earlier attempts, skipped on resume. Empty for a first run. */
  readonly completedSteps: ReadonlySet<StepRef>;
}

/** Control of one running worker. */
export interface WorkerHandle {
  /** Asks the worker to stop. The pool escalates to killing it after the grace period. */
  cancel(reason: string): void;

  /** Forwards an answer to the worker's pending question. */
  answer(answer: JobAnswer): void;

  /** Kills the worker's whole process group immediately. Resolves once it has exited. */
  kill(): Promise<void>;
}

/**
 * Starts and controls job worker processes. Process mechanics only: no queueing, no limits, no
 * status changes and no persistence (those belong to `JobCoordinator`, ADR-0007).
 *
 * Promises:
 * - Exactly one worker process per started job, in its own process group.
 * - Every message from the worker is validated; an invalid one kills the worker
 *   (`exited` with `protocolError`).
 * - Heartbeat timeout and cancel grace period are enforced here, with values from configuration.
 * - `listener` receives events in order and `exited` exactly once, last.
 * - A plan that reads from mounted roots gets every root of each mount chain (the archive's own
 *   root first). The worker runs the plugin's provider code itself, with read access to the
 *   plugin's directory and to the outermost source file only (brief 7.1, 8.1). A plan with
 *   `pluginOperation` steps also gets the code of those plugins; their reads are limited to the
 *   step's inputs and their writes to partial files of its declared outputs.
 * - Temporary files announced by `stepStarted` or `partialFile` are removed when the worker is killed, through the
 *   root's `VfsProvider`, and only when `isPartialFileFor(path, jobId)` holds and the file lies in the
 *   directory of the step's target (or below a declared output of a `pluginOperation` step). Any
 *   other announced path is a protocol error (`protocolError`).
 */
export interface WorkerPool {
  start(
    request: WorkerStartRequest,
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError>;

  /**
   * Kills worker processes left over from a previous server run (identified safely, never by PID
   * alone) and removes their temporary files. Called once at startup.
   */
  cleanupOrphans(jobs: readonly Job[]): Promise<void>;
}
