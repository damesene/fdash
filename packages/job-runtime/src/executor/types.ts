import type {
  CancellationSignal,
  Clock,
  ConflictAnswer,
  ConflictQuestion,
  RootRegistry,
} from "@fdash/application";
import type {
  DomainError,
  JobId,
  JobProgress,
  JobResult,
  JobStep,
  Plan,
  StepRef,
  VfsPath,
} from "@fdash/domain";

/** Where the executor reports to; the worker runtime turns these into IPC messages. */
export interface ExecutionReporter {
  /** Already throttled by the executor (at most four per second, brief 7.3). */
  progress(progress: JobProgress): void;
  /** A step begins; `partial` is the temporary file it writes, deleted if the worker is killed. */
  stepStarted(ref: StepRef, current: VfsPath | undefined, partial: VfsPath | undefined): void;
  stepDone(step: JobStep): void;
  /** Asks the user; resolves `undefined` when the job is cancelled while it waits. */
  ask(question: Omit<ConflictQuestion, "questionId">): Promise<ConflictAnswer | undefined>;
  warn(message: string, fields?: Readonly<Record<string, unknown>>): void;
}

export interface ExecutionInput {
  readonly jobId: JobId;
  readonly plan: Plan;
  readonly roots: RootRegistry;
  /** Steps completed in earlier attempts; they are skipped (brief 7.4). */
  readonly completedSteps: ReadonlySet<StepRef>;
  readonly signal: CancellationSignal;
  readonly reporter: ExecutionReporter;
  readonly clock: Clock;
  /** Compare checksums, not only sizes, before a cross-device move deletes its source. */
  readonly verifyChecksum: boolean;
}

export type ExecutionOutcome =
  | { readonly status: "succeeded"; readonly result: JobResult }
  | { readonly status: "cancelled"; readonly result: JobResult }
  | { readonly status: "failed"; readonly result: JobResult; readonly error: DomainError };
