import type { Job } from "@fdash-app/domain";
import type { CoreEvent } from "../events.ts";
import type { LiveJob } from "../ports/job-scheduler.ts";

/**
 * The `JobCoordinator`'s part of a restart (brief 8.4): whether queued jobs are held, the mark
 * clients see on them, and the listeners told the number of running jobs as it changes.
 */
export class RestartHold {
  #held = false;
  readonly #listeners: ((count: number) => void)[] = [];
  #lastCount = 0;

  get held(): boolean {
    return this.#held;
  }

  /** Sets the hold; false when it was already so. */
  set(held: boolean): boolean {
    if (this.#held === held) return false;
    this.#held = held;
    return true;
  }

  /** A queued job's update carries the hold while it lasts ("Waiting for application restart"). */
  mark(event: CoreEvent): CoreEvent {
    return this.#held && event.type === "job.updated" && event.job.status === "queued"
      ? { ...event, holdReason: "restart" }
      : event;
  }

  /** The live view of a queued job while held. */
  live(queued: readonly Job[], id: Job["id"]): LiveJob | undefined {
    if (!this.#held) return undefined;
    const job = queued.find((candidate) => candidate.id === id);
    return job === undefined ? undefined : { job, holdReason: "restart" };
  }

  onCountChanged(listener: (count: number) => void): void {
    this.#listeners.push(listener);
  }

  /** Tells the listeners the number of running jobs when it changed. */
  report(count: number): void {
    if (count === this.#lastCount) return;
    this.#lastCount = count;
    for (const listener of this.#listeners) listener(count);
  }
}
