import { type DomainError, ok, type Result } from "@fdash-app/domain";
import type { ApplicationLifecycle } from "./ports/application-lifecycle.ts";
import type { Clock } from "./ports/clock.ts";
import type { EventPublisher } from "./ports/event-publisher.ts";
import type { Logger } from "./ports/logger.ts";
import {
  cancelRestart,
  holdsNewJobs,
  IDLE_RESTART,
  onRunningJobsChanged,
  type RestartMode,
  type RestartState,
  type RestartView,
  requestRestart,
} from "./restart.ts";

/**
 * What a restart needs from the jobs (implemented by `JobCoordinator`): hold queued jobs, stop the
 * running ones as `interrupted`, and the number of running jobs as it changes.
 */
export interface RestartJobs {
  /** While held, no queued job starts and none is accepted to run at once; queued jobs show the hold. */
  holdQueued(held: boolean): Promise<void>;
  /** Stops every running job; each becomes `interrupted` (resumable after the restart, brief 8.4). */
  interruptRunning(): Promise<void>;
  /** Jobs that run now: with a worker process (running, cancelling, waiting for input) or uploading. */
  runningJobs(): number;
  /** Called after every change of {@link runningJobs}. */
  onRunningJobsChanged(listener: (count: number) => void): void;
}

export interface RestartCoordinatorDeps {
  readonly jobs: RestartJobs;
  readonly lifecycle: ApplicationLifecycle;
  readonly events: EventPublisher;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Whether plugin changes wait for a restart (`PluginManager.hasPendingChanges`). */
  readonly pendingChanges: () => boolean;
}

/**
 * Drives a controlled restart (brief 8.4, ADR-0012) with the pure state model of `restart.ts`:
 * `now` interrupts the running jobs and restarts; `afterJobs` holds queued jobs and restarts when
 * the last running job ends, until it is cancelled. Every change is announced as `system.restart`.
 * The restart itself runs after the request was answered, so the client hears it first.
 */
export class RestartCoordinator {
  readonly #deps: RestartCoordinatorDeps;
  #state: RestartState = IDLE_RESTART;
  #performing: Promise<void> | undefined;

  constructor(deps: RestartCoordinatorDeps) {
    this.#deps = deps;
    deps.jobs.onRunningJobsChanged((count) => {
      const next = onRunningJobsChanged(this.#state, count);
      if (next !== this.#state) void this.#enter(next);
      else if (this.#state.status === "scheduled") this.#publish();
    });
  }

  view(): RestartView {
    return {
      ...this.#state,
      pendingChanges: this.#deps.pendingChanges(),
      runningJobs: this.#deps.jobs.runningJobs(),
      startId: this.#deps.lifecycle.startId,
    };
  }

  /** Requests a restart; `CONFLICT` once one is in progress. */
  async request(mode: RestartMode): Promise<Result<RestartView, DomainError>> {
    const next = requestRestart(this.#state, mode, {
      now: this.#deps.clock.now(),
      runningJobs: this.#deps.jobs.runningJobs(),
    });
    if (!next.ok) return next;
    this.#deps.logger.info("Restart requested", { mode, status: next.value.status });
    await this.#enter(next.value);
    return ok(this.view());
  }

  /** Cancels a scheduled restart: queued jobs start again. `CONFLICT` once it is in progress. */
  async cancel(): Promise<Result<RestartView, DomainError>> {
    const next = cancelRestart(this.#state);
    if (!next.ok) return next;
    if (next.value !== this.#state) this.#deps.logger.info("Scheduled restart cancelled");
    await this.#enter(next.value);
    return ok(this.view());
  }

  /** Resolves once a restart that has begun has handed over to the lifecycle (for tests). */
  async settled(): Promise<void> {
    await this.#performing;
  }

  async #enter(next: RestartState): Promise<void> {
    const previous = this.#state;
    this.#state = next;
    if (holdsNewJobs(next) !== holdsNewJobs(previous)) await this.#deps.jobs.holdQueued(holdsNewJobs(next));
    this.#publish();
    if (next.status === "restarting" && previous.status !== "restarting") {
      // Started after the caller's answer is on its way: a restart ends this process.
      this.#performing = Promise.resolve().then(() => this.#perform(next.mode));
    }
  }

  async #perform(mode: RestartMode): Promise<void> {
    if (mode === "now") await this.#deps.jobs.interruptRunning();
    this.#deps.logger.info("Restarting the application", { mode });
    await this.#deps.lifecycle.restart();
  }

  #publish(): void {
    this.#deps.events.publish({ type: "system.restart", state: this.view() });
  }
}
