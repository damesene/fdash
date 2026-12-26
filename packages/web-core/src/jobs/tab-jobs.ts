import type { CarriedJob, JobDto } from "@fdash-app/contracts";

interface TabJob {
  readonly tabId: string;
  /** A task whose plan may still open its preview by itself (`pageTaskStep`). */
  readonly isAwaited: boolean;
}

/**
 * The jobs that the pages and screens in the tabs of this window started, and the jobs of the plans they proposed. They go with
 * their tab to another window, which then asks and tells about them (ADR-0038, amendment of 2026-12-26). A window that was loaded
 * again knows none.
 */
export class TabJobs {
  readonly #only: string | undefined;
  readonly #listeners = new Set<() => void>();
  #jobs: ReadonlyMap<string, TabJob> = new Map();

  /** `only`: the tab of a window with one, where every job belongs to it, also that of a command. */
  constructor(only?: string) {
    this.#only = only;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** By job id; a new map for every change. */
  readonly all = (): ReadonlyMap<string, TabJob> => this.#jobs;

  /** The tab of each task that is awaited, by job id. */
  get awaited(): ReadonlyMap<string, string> {
    return new Map([...this.#jobs].flatMap(([id, { tabId, isAwaited }]) => (isAwaited ? [[id, tabId]] : [])));
  }

  /** The page or screen in a tab started a task. */
  taskStarted(tabId: string, jobId: string): void {
    this.#put(jobId, { tabId, isAwaited: true });
  }

  /** A command or a plan led to a job; `taskId`: the page's task that proposed the plan. */
  jobStarted(jobId: string, taskId: string | undefined): void {
    const tabId = this.#jobs.get(taskId ?? "")?.tabId ?? this.#only;
    if (tabId !== undefined) this.#put(jobId, { tabId, isAwaited: false });
  }

  /** The list of jobs came: a job that runs one of these again belongs to the same tab. */
  follow(jobs: readonly JobDto[]): void {
    for (const { id, retriedAs } of jobs) {
      const tabId = this.#jobs.get(id)?.tabId;
      if (tabId === undefined || retriedAs === undefined || this.#jobs.has(retriedAs)) continue;
      this.#put(retriedAs, { tabId, isAwaited: false });
    }
  }

  /** Nothing opens by itself for these tasks any more. */
  settled(jobIds: readonly string[]): void {
    this.#change(
      [...this.#jobs].map(([id, job]) => [id, jobIds.includes(id) ? { ...job, isAwaited: false } : job]),
    );
  }

  /** What goes with a tab to another window. */
  ofTab(tabId: string): readonly CarriedJob[] {
    return [...this.#jobs].flatMap(([id, job]) =>
      job.tabId === tabId ? [{ id, isAwaited: job.isAwaited }] : [],
    );
  }

  receive(tabId: string, jobs: readonly CarriedJob[]): void {
    this.#change([...this.#jobs, ...jobs.map(({ id, isAwaited }) => [id, { tabId, isAwaited }] as const)]);
  }

  release(tabId: string): void {
    this.#change([...this.#jobs].filter(([, job]) => job.tabId !== tabId));
  }

  #put(jobId: string, job: TabJob): void {
    this.#change([...this.#jobs, [jobId, job]]);
  }

  #change(jobs: readonly (readonly [string, TabJob])[]): void {
    this.#jobs = new Map(jobs);
    for (const listener of this.#listeners) listener();
  }
}
