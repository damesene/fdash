import type {
  DomainError,
  DownloadRun,
  IntendedStep,
  Job,
  JobId,
  JobProgress,
  JobResult,
  JobStep,
  Result,
  RootId,
  StepRef,
  VfsPath,
} from "@fdash-app/domain";
import type { JobAnswer, JobQuestion } from "../jobs.ts";
import type { PluginTaskOutput } from "../plugins.ts";
import type { JobLogEntry, LeftFiles, RecordedStepPage, RecordedStepPageRequest } from "./job-repository.ts";
import type { IncomingBinaryStream } from "./message-transport.ts";
import type { PluginHostSpec } from "./plugin-host-pool.ts";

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
  /**
   * Steps the worker is about to begin. It waits for `WorkerHandle.intentsRecorded` with `batch`
   * before it changes anything.
   */
  | { readonly type: "stepsIntended"; readonly batch: number; readonly steps: readonly IntendedStep[] }
  | { readonly type: "question"; readonly question: JobQuestion }
  /** The file of a download job begins; its bytes come on `stream` (ADR-0033). */
  | { readonly type: "download"; readonly stream: IncomingBinaryStream }
  | { readonly type: "log"; readonly entry: JobLogEntry }
  | {
      readonly type: "result";
      readonly status: "succeeded" | "failed" | "cancelled";
      readonly result?: JobResult;
      readonly error?: DomainError;
      /** What a succeeded plugin task returned, read and mapped by the adapter (not yet validated). */
      readonly pluginOutput?: PluginTaskOutput;
    }
  /** Always the last event of a worker. */
  | {
      readonly type: "exited";
      readonly reason: WorkerExitReason;
      readonly exitCode: number | null;
      readonly signal: string | null;
      /** Its temporary files whose removal failed or did not end in time (a disk that hangs). */
      readonly leftFiles?: readonly VfsPath[];
    };

export interface WorkerStartRequest {
  readonly job: Job;
  /**
   * What earlier attempts recorded about their steps (done, skipped, or begun without a known end),
   * read page by page as the worker asks (F-07); `NO_RECORDED_STEPS` for a first run.
   */
  readonly recordedSteps: RecordedStepSource;
  /** What a `pluginTask` job needs to run its plugin (required for that kind). */
  readonly pluginTask?: PluginTaskLaunch;
  /** The plugins a plan job's mounts and plugin operations need (absent when it needs none). */
  readonly planPlugins?: PlanPluginsLaunch;
  /** What a `download` job runs (required for that kind, ADR-0033). */
  readonly download?: DownloadLaunch;
}

/**
 * Where a worker's recorded steps come from: pages in keyset order (F-07), read only when the
 * worker asks, so a resume after millions of steps never holds them all in the server.
 */
export interface RecordedStepSource {
  page(request: RecordedStepPageRequest): Promise<Result<RecordedStepPage, DomainError>>;
}

/**
 * A download job's run (ADR-0033): its plugin operation, the items it packs and the file's name,
 * with the operation's plugin and the providers of mounts the items lie in.
 */
export interface DownloadLaunch {
  readonly run: DownloadRun;
  readonly plugins: PlanPluginsLaunch;
}

/**
 * The plugin code a plan job runs in sandboxes of its worker (ADR-0013): VFS providers of the
 * mounts it reads from, plugin operations it executes.
 */
export interface PlanPluginsLaunch {
  readonly plugins: readonly PlanPlugin[];
  readonly caller: { readonly userId: string; readonly displayName: string };
}

export interface PlanPlugin {
  readonly plugin: PluginHostSpec;
  /** Full ids of the plugin's VFS providers (`<pluginId>.<id>`). */
  readonly providers: readonly string[];
  /** Output kind of each of its operations, by operation id (`download`: a download job's, ADR-0033). */
  readonly operationOutputs: Readonly<Record<string, "file" | "directory" | "download">>;
}

/** How a plugin task runs (ADR-0013, ADR-0024): the plugin, what it may read, whom it acts for. */
export interface PluginTaskLaunch {
  readonly plugin: PluginHostSpec;
  /** Roots the task may read: its manifest grants `fs: "read"` and the job's owner may read them. */
  readonly readableRoots: readonly RootId[];
  /** Hosts the task may reach over `http.fetch`: the manifest's `permissions.network` (brief 8.8). */
  readonly network: readonly string[];
  readonly caller: { readonly userId: string; readonly displayName: string };
}

/** Control of one running worker. */
export interface WorkerHandle {
  /** Asks the worker to stop. The pool escalates to killing it after the grace period. */
  cancel(reason: string): void;

  /** Forwards an answer to the worker's pending question. */
  answer(answer: JobAnswer): void;

  /** Tells the worker that the steps of a `stepsIntended` event are stored, so it may begin them. */
  intentsRecorded(batch: number): void;

  /**
   * Ends the worker for a restart: it is asked to stop, so it reports the steps it finished and
   * removes its partial file, and is killed when it does not within a short grace period. Resolves
   * with `true` once it has exited; its events arrive before that. `false` when it is still there some
   * time after the kill: it hangs in the kernel, and nothing can end it now.
   */
  stop(): Promise<boolean>;

  /** Kills the worker's whole process group immediately. Resolves once it has exited. */
  kill(): Promise<void>;
}

/** A second search for the temporary files of some jobs, which ends by itself. */
export interface JobSearch {
  readonly jobIds: readonly JobId[];
  /** Resolves when it has ended, with whether it looked everywhere and removed all it found. */
  readonly searched: Promise<boolean>;
}

/** The search for temporary files that `cleanupOrphans` began and does not wait for. */
export interface OrphanCleanup {
  readonly searched: Promise<boolean>;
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
 * - A plan job gets the roots it touches; a plan that reads from mounted roots gets every root of
 *   each mount chain (the archive's own root first). Plugin code (mount providers, `pluginOperation`
 *   steps) never runs in the worker: the worker starts a plugin sandbox process for it (ADR-0013),
 *   which reads only what the worker serves it and writes only through the worker. Plugin operation
 *   outputs use `stepStarted` partial files (STATUS C-70).
 * - A `download` job's worker announces its file's stream once (`download`), which is handed on as
 *   the `download` event; a second one, or one of another kind of job, is a protocol error.
 * - Steps recorded in earlier attempts reach the worker page by page, as it asks (F-07): the pool
 *   reads each page from `recordedSteps` only then. A page that cannot be read fails the job
 *   (`result` with the error, then the worker is killed).
 * - Temporary files announced by `stepStarted` are removed through
 *   the root's `VfsProvider` when the worker is killed or crashes, every one whose step was not
 *   reported done. The pool accepts an announced file only when `isPartialFileFor(path, jobId)`
 *   holds, the path is not inside a mount and it lies in a root the plan writes to; any other
 *   announced path is a protocol error (`protocolError`). Created directories are handled inside
 *   the pool; they are not `WorkerEvent`s.
 * - A worker of another protocol version fails its job with `UNSUPPORTED` (reason
 *   `incompatibleWorkerProtocol`, G19), reported as a `result` before `exited`.
 */
export interface WorkerPool {
  start(
    request: WorkerStartRequest,
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError>;

  /**
   * Kills worker processes left over from a previous server run (identified safely, never by PID
   * alone) and removes their temporary files. Called once at startup. Resolves once the leftover
   * workers are killed; the temporary files are removed by a worker process in the background
   * (principle 3, brief 14 item 9), and a job of `jobs` started meanwhile waits for it, reporting
   * a `progress` event with `waiting: true` until its worker starts (R-B1). `searched` resolves when
   * that worker has ended, with whether it looked everywhere and removed all it found.
   */
  cleanupOrphans(jobs: readonly Job[]): Promise<OrphanCleanup>;

  /**
   * Searches again for temporary files of jobs whose search did not end, now without a limit on the
   * entries it looks at. The answer names every job once, in groups that end each by itself, so a root
   * that does not answer only holds up the jobs that use it. Few groups are searched at a time, never two with a common root.
   */
  searchAgain(jobs: readonly Job[]): readonly JobSearch[];

  /**
   * Removes temporary files that stayed after jobs of an earlier run had ended, in a worker process.
   * Only a job they belong to that runs again waits for it, because it would use the same names. A file in a root that is no longer configured cannot be reached and is only
   * logged. Resolves when it has ended, with whether nothing is left to try again.
   */
  removeLeftFiles(left: readonly LeftFiles[]): Promise<boolean>;
}
