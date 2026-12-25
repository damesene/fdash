import type { FrameJob } from "@fdash-app/contracts";

/** The plugin's jobs as fdash told the page: kept until something listens, so the first ones are not lost. */
export class PageJobs {
  readonly #listeners: ((job: FrameJob) => void)[] = [];
  readonly #early = new Map<string, FrameJob>();

  changed(job: FrameJob): void {
    if (this.#listeners.length === 0) this.#early.set(job.jobId, job);
    for (const listener of this.#listeners) listener(job);
  }

  listen(listener: (job: FrameJob) => void): void {
    this.#listeners.push(listener);
    const early = [...this.#early.values()];
    this.#early.clear();
    for (const job of early) listener(job);
  }
}
