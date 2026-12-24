import type {
  ByteSource,
  CancellationSignal,
  Clock,
  ConflictAnswer,
  ConflictQuestion,
  InvalidNameQuestion,
  RootRegistry,
  VfsProvider,
} from "@fdash-app/application";
import type {
  DomainError,
  IntendedStep,
  JobId,
  JobProgress,
  JobResult,
  JobStep,
  Operation,
  Plan,
  RecordedOutcome,
  Result,
  StepRef,
  VfsPath,
} from "@fdash-app/domain";

/** A question about a conflict or a name the target cannot store, both answered with a resolution. */
export type UserQuestion = Omit<ConflictQuestion, "questionId"> | Omit<InvalidNameQuestion, "questionId">;

export interface IntendOptions {
  /**
   * The job goes on after them also when it is cancelled: they are sent and waited for all the same. The
   * wait ends with the worker at the latest, which the supervisor kills some time after a cancel.
   */
  readonly evenIfCancelled?: boolean;
}

/** Where the executor reports to; the worker runtime turns these into IPC messages. */
export interface ExecutionReporter {
  /** Already throttled by the executor (at most four per second, brief 7.3). */
  progress(progress: JobProgress): void;
  /** A step begins; `partial` is the temporary file it writes, deleted if the worker is killed. */
  stepStarted(ref: StepRef, current: VfsPath | undefined, partial: VfsPath | undefined): void;
  stepDone(step: JobStep): void;
  /**
   * Resolves when the steps are recorded durably, so they may begin, or when the job is cancelled
   * (check that before going on). Until then nothing of them may change a file.
   */
  stepsIntended(steps: readonly IntendedStep[], options?: IntendOptions): Promise<void>;
  /** Asks the user; resolves `undefined` when the job is cancelled while it waits. */
  ask(question: UserQuestion): Promise<ConflictAnswer | undefined>;
  warn(message: string, fields?: Readonly<Record<string, unknown>>): void;
}

export interface ExecutionInput {
  readonly jobId: JobId;
  readonly plan: Plan;
  readonly roots: RootRegistry;
  /** What earlier attempts recorded: finished steps are not done again (brief 7.4). */
  readonly recordedSteps: ReadonlyMap<StepRef, RecordedOutcome>;
  /** An earlier attempt began the plan, also when it recorded no step (a resumed or retried job). */
  readonly continues: boolean;
  readonly signal: CancellationSignal;
  readonly reporter: ExecutionReporter;
  readonly clock: Clock;
  /** Compare checksums, not only sizes, before a cross-device move deletes its source. */
  readonly verifyChecksum: boolean;
  /** Providers of the mounted roots the plan reads from, opened before it runs, by root key. */
  readonly mounts?: ReadonlyMap<string, VfsProvider>;
  /** Runs `pluginOperation` steps in plugin sandboxes; without it they fail as unsupported. */
  readonly plugins?: PluginOperationRunner;
}

export type PluginOperationStep = Extract<Operation, { type: "pluginOperation" }>;

/** Where a plugin operation's code runs (a sandbox of the worker, ADR-0013). */
export interface PluginOperationRunner {
  /** The manifest `output` of the operation; `undefined` when the plugin does not declare it. */
  outputKind(pluginId: string, operationId: string): "file" | "directory" | undefined;
  /** Runs the operation; resolves after every output it began was written or failed. */
  run(operation: PluginOperationStep, io: OperationIo): Promise<Result<void, DomainError>>;
}

/** Writes one output file from the plugin's bytes into place. */
export type OutputSink = (data: ByteSource) => Promise<Result<void, DomainError>>;

/**
 * What the executor gives a running plugin operation: read access to its inputs, its declared
 * outputs as the only places it writes (partial files, conflict policy, steps), and progress.
 */
export interface OperationIo {
  readonly signal: CancellationSignal;
  /** The provider to read an input (or an item below one) from; `PERMISSION_DENIED` elsewhere. */
  input(path: VfsPath): Result<VfsProvider, DomainError>;
  mkdir(path: VfsPath): Promise<Result<void, DomainError>>;
  /** A sink for the file, or `undefined` when the conflict policy skips it. */
  begin(path: VfsPath, mtimeMs: number | undefined): Promise<Result<OutputSink | undefined, DomainError>>;
  progress(update: { readonly bytesTotal?: number; readonly itemsTotal?: number }): void;
  /** Bytes of the inputs the plugin read (a download job's progress, ADR-0033). */
  readonly inputBytes?: (bytes: number) => void;
}

export type ExecutionOutcome =
  | { readonly status: "succeeded"; readonly result: JobResult }
  | { readonly status: "cancelled"; readonly result: JobResult }
  | { readonly status: "failed"; readonly result: JobResult; readonly error: DomainError };
