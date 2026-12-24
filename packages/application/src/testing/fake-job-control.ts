import {
  consumeDraft,
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  markRetried,
  ok,
  type Plan,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import type { JobAnswer } from "../jobs.ts";
import type { FileWatcher, Unsubscribe } from "../ports/file-watcher.ts";
import type { JobRepository, LeftFiles } from "../ports/job-repository.ts";
import type { JobScheduler, LiveJob } from "../ports/job-scheduler.ts";
import type {
  JobSearch,
  OrphanCleanup,
  WorkerEvent,
  WorkerHandle,
  WorkerPool,
  WorkerStartRequest,
} from "../ports/worker-pool.ts";

/**
 * Records what use cases ask the scheduler to do. Like the real scheduler it saves submitted jobs
 * (once per id), drafts and pasted or started drafts, and deletes discarded ones in the given repository,
 * but it never runs a job or changes a status otherwise.
 */
export class FakeJobScheduler implements JobScheduler {
  readonly submitted: Job[] = [];
  readonly cancelled: JobId[] = [];
  readonly answers: { id: JobId; answer: JobAnswer }[] = [];
  readonly #jobs: JobRepository;

  constructor(jobs: JobRepository) {
    this.#jobs = jobs;
  }

  async submit(job: Job): Promise<Result<Job, DomainError>> {
    const known = await this.#jobs.get(job.id);
    if (known.ok) return known;
    const saved = await this.#jobs.save(job);
    if (!saved.ok) return saved;
    this.submitted.push(job);
    return ok(job);
  }

  async createDraft(job: Job): Promise<Result<Job, DomainError>> {
    if ((await this.#jobs.get(job.id)).ok) return err(domainError("CONFLICT", "Id taken"));
    const saved = await this.#jobs.save(job);
    return saved.ok ? ok(job) : saved;
  }

  async updateDraft(
    id: JobId,
    change: (draft: Job) => Result<Job, DomainError>,
  ): Promise<Result<Job, DomainError>> {
    const draft = await this.#draft(id);
    if (!draft.ok) return draft;
    const changed = change(draft.value);
    if (!changed.ok) return changed;
    const saved = await this.#jobs.save(changed.value);
    return saved.ok ? changed : saved;
  }

  async consumeDraft(basedOn: Job, plan: Plan): Promise<Result<Job, DomainError>> {
    const draft = await this.#draft(basedOn.id);
    if (!draft.ok) return draft;
    const queued = consumeDraft(draft.value, plan, 0);
    if (!queued.ok) return queued;
    const saved = await this.#jobs.save(queued.value);
    if (!saved.ok) return saved;
    this.submitted.push(queued.value);
    return queued;
  }

  async #draft(id: JobId): Promise<Result<Job, DomainError>> {
    const job = await this.#jobs.get(id);
    if (!job.ok) return job;
    return job.value.status === "draft" ? job : err(domainError("INVALID_TRANSITION", "Not a draft"));
  }

  async resume(id: JobId): Promise<Result<Job, DomainError>> {
    return this.#jobs.get(id);
  }

  async retry(failedId: JobId, retry: Job): Promise<Result<Job, DomainError>> {
    const failed = await this.#jobs.get(failedId);
    if (!failed.ok) return failed;
    const marked = markRetried(failed.value, retry.id);
    if (!marked.ok) return marked;
    await this.#jobs.save(marked.value);
    await this.#jobs.copyRecordedSteps(failedId, retry.id);
    return this.submit(retry);
  }

  async discard(id: JobId): Promise<Result<void, DomainError>> {
    return this.#jobs.delete(id);
  }

  async expireDrafts(createdBefore: number): Promise<Result<number, DomainError>> {
    const drafts = await this.#jobs.list({ owner: "all", statuses: ["draft"] });
    if (!drafts.ok) return drafts;
    const old = drafts.value.filter((job) => job.createdAt < createdBefore);
    for (const job of old) await this.#jobs.delete(job.id);
    return ok(old.length);
  }

  async cancel(id: JobId): Promise<Result<void, DomainError>> {
    this.cancelled.push(id);
    return ok();
  }

  async answer(id: JobId, answer: JobAnswer): Promise<Result<void, DomainError>> {
    this.answers.push({ id, answer });
    return ok();
  }

  /** Live states a test sets up (`liveJobs.set(id, ...)`). */
  readonly liveJobs = new Map<JobId, LiveJob>();

  live(id: JobId): LiveJob | undefined {
    return this.liveJobs.get(id);
  }
}

/** A worker started by {@link FakeWorkerPool}; the test drives it by emitting events. */
export class FakeWorker implements WorkerHandle {
  readonly request: WorkerStartRequest;
  readonly cancelReasons: string[] = [];
  readonly answers: JobAnswer[] = [];
  readonly recordedBatches: number[] = [];
  /** What the worker still reports when it is stopped, before it exits. */
  lastEvents: readonly WorkerEvent[] = [];
  stopped = false;
  /** It is still there after it was killed: it hangs in the kernel. */
  stuck = false;
  killed = false;
  readonly #listener: (event: WorkerEvent) => void;

  constructor(request: WorkerStartRequest, listener: (event: WorkerEvent) => void) {
    this.request = request;
    this.#listener = listener;
  }

  emit(event: WorkerEvent): void {
    this.#listener(event);
  }

  cancel(reason: string): void {
    this.cancelReasons.push(reason);
  }

  answer(answer: JobAnswer): void {
    this.answers.push(answer);
  }

  intentsRecorded(batch: number): void {
    this.recordedBatches.push(batch);
  }

  async stop(): Promise<boolean> {
    this.stopped = true;
    for (const event of this.lastEvents) this.#listener(event);
    if (this.stuck) return false;
    this.#listener({ type: "exited", reason: "completed", exitCode: 0, signal: null });
    return true;
  }

  async kill(): Promise<void> {
    this.killed = true;
    this.#listener({ type: "exited", reason: "crashed", exitCode: null, signal: "SIGKILL" });
  }
}

/** Starts fake workers instead of processes. Set `failNextStart` to simulate a spawn failure. */
export class FakeWorkerPool implements WorkerPool {
  readonly workers: FakeWorker[] = [];
  readonly orphanCleanups: (readonly Job[])[] = [];
  readonly secondSearches: (readonly Job[])[] = [];
  /** What a search for temporary files answers, and when: `false` when it was cut off. */
  searched: Promise<boolean> = Promise.resolve(true);
  /** Jobs whose second search does not end. */
  readonly hanging = new Set<JobId>();
  readonly leftCleanups: (readonly LeftFiles[])[] = [];
  /** Whether `removeLeftFiles` succeeds; not when the disk still hangs. */
  removesLeftFiles = true;
  failNextStart = false;

  start(
    request: WorkerStartRequest,
    listener: (event: WorkerEvent) => void,
  ): Result<WorkerHandle, DomainError> {
    if (this.failNextStart) {
      this.failNextStart = false;
      return err(domainError("IO_ERROR", "Simulated spawn failure"));
    }
    const worker = new FakeWorker(request, listener);
    this.workers.push(worker);
    return ok(worker);
  }

  async cleanupOrphans(jobs: readonly Job[]): Promise<OrphanCleanup> {
    this.orphanCleanups.push(jobs);
    return { searched: this.searched };
  }

  /** One group for each job. */
  searchAgain(jobs: readonly Job[]): readonly JobSearch[] {
    this.secondSearches.push(jobs);
    return jobs.map(({ id }) => ({
      jobIds: [id],
      searched: this.hanging.has(id) ? new Promise(() => undefined) : this.searched,
    }));
  }

  async removeLeftFiles(left: readonly LeftFiles[]): Promise<boolean> {
    this.leftCleanups.push(left);
    return this.removesLeftFiles;
  }

  workerFor(jobId: JobId): FakeWorker | undefined {
    return this.workers.find((worker) => worker.request.job.id === jobId);
  }
}

/** Records watches; `trigger` simulates a change in a watched directory. */
export class FakeFileWatcher implements FileWatcher {
  readonly #listeners = new Map<string, Set<(dir: VfsPath) => void>>();

  watch(dir: VfsPath, onChange: (dir: VfsPath) => void): Unsubscribe {
    const key = dir.toString();
    const set = this.#listeners.get(key) ?? new Set();
    set.add(onChange);
    this.#listeners.set(key, set);
    return () => {
      set.delete(onChange);
      if (set.size === 0) {
        this.#listeners.delete(key);
      }
    };
  }

  watched(): readonly string[] {
    return [...this.#listeners.keys()];
  }

  trigger(dir: VfsPath): void {
    for (const listener of this.#listeners.get(dir.toString()) ?? []) {
      listener(dir);
    }
  }
}
