import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";

/**
 * Controlled restart of the application (brief 8.4). Installing, upgrading and removing plugins take
 * effect at the next start, so the owner restarts the server in one of two modes:
 * - `now`: running jobs are cancelled in a controlled way and become `interrupted` (resumable);
 * - `afterJobs`: no new job starts; the restart happens when the running jobs have finished.
 */
export type RestartMode = "now" | "afterJobs";

export type RestartState =
  | { readonly status: "idle" }
  /** Waiting for running jobs; queued jobs are held. Can be cancelled. */
  | { readonly status: "scheduled"; readonly mode: "afterJobs"; readonly requestedAt: number }
  /** Shutting down; cannot be cancelled any more. */
  | { readonly status: "restarting"; readonly mode: RestartMode; readonly requestedAt: number };

export const IDLE_RESTART: RestartState = { status: "idle" };

/** True when the job coordinator must not start queued jobs. */
export function holdsNewJobs(state: RestartState): boolean {
  return state.status !== "idle";
}

/**
 * Requests a restart. `now` goes straight to `restarting`; `afterJobs` schedules it, or restarts at
 * once when nothing runs. Requesting `now` while scheduled escalates. A second request while
 * restarting fails with `CONFLICT`.
 */
export function requestRestart(
  state: RestartState,
  mode: RestartMode,
  /** `runningJobs`: jobs with a worker process (see {@link onRunningJobsChanged}). */
  context: { readonly now: number; readonly runningJobs: number },
): Result<RestartState, DomainError> {
  if (state.status === "restarting") {
    return err(domainError("CONFLICT", "A restart is already in progress"));
  }
  if (mode === "now" || context.runningJobs === 0) {
    return ok({ status: "restarting", mode, requestedAt: context.now });
  }
  if (state.status === "scheduled") {
    return ok(state);
  }
  return ok({ status: "scheduled", mode: "afterJobs", requestedAt: context.now });
}

/** Cancels a scheduled restart. Fails with `CONFLICT` once the restart is in progress. */
export function cancelRestart(state: RestartState): Result<RestartState, DomainError> {
  switch (state.status) {
    case "idle":
      return ok(state);
    case "scheduled":
      return ok(IDLE_RESTART);
    case "restarting":
      return err(domainError("CONFLICT", "The restart is already in progress"));
  }
}

/**
 * Called whenever the number of running jobs changes: a scheduled restart starts at zero. "Running"
 * means a worker process exists: status `running`, `cancelling` or `waitingInput` (a job waiting
 * for an answer keeps a scheduled restart waiting until it is answered or cancelled).
 */
export function onRunningJobsChanged(state: RestartState, runningJobs: number): RestartState {
  return state.status === "scheduled" && runningJobs === 0
    ? { status: "restarting", mode: "afterJobs", requestedAt: state.requestedAt }
    : state;
}

/** The restart state as clients see it (`GET /system/restart`, `system.restart`). */
export type RestartView = RestartState & {
  /** Plugin changes wait for the restart (brief 11.11). */
  readonly pendingChanges: boolean;
  readonly runningJobs: number;
  /** This start of the application; a client that sees another one reloads. */
  readonly startId: string;
};
