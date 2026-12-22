import { type DomainError, domainError, err, ok, type Result, type UserIdentity } from "@fdash-app/domain";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { RestartMode, RestartView } from "../restart.ts";
import type { RestartCoordinator } from "../restart-coordinator.ts";

/** What the restart use cases need: the access policy and the `RestartCoordinator`. */
export interface RestartUseCaseDeps {
  readonly access: AccessPolicy;
  /** Without it (a core embedded without a lifecycle) restarting is `UNSUPPORTED`. */
  readonly restart?: Pick<RestartCoordinator, "view" | "request" | "cancel">;
}

function control(deps: RestartUseCaseDeps): Result<NonNullable<RestartUseCaseDeps["restart"]>, DomainError> {
  return deps.restart === undefined
    ? err(domainError("UNSUPPORTED", "This fdash cannot restart itself"))
    : ok(deps.restart);
}

/** The restart state (brief 11.11): idle, scheduled after jobs, or restarting. */
export class GetRestartState {
  readonly #deps: RestartUseCaseDeps;

  constructor(deps: RestartUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity): Promise<Result<RestartView, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "read", { kind: "system" });
    if (!allowed.ok) return allowed;
    const restart = control(this.#deps);
    return restart.ok ? ok(restart.value.view()) : restart;
  }
}

/**
 * Restarts the application (brief 8.4): `now` interrupts running jobs (resumable afterwards),
 * `afterJobs` holds queued jobs and restarts when the running ones have finished.
 */
export class RequestRestart {
  readonly #deps: RestartUseCaseDeps;

  constructor(deps: RestartUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, mode: RestartMode): Promise<Result<RestartView, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "manage", { kind: "system" });
    if (!allowed.ok) return allowed;
    const restart = control(this.#deps);
    return restart.ok ? restart.value.request(mode) : restart;
  }
}

/** Cancels a scheduled restart; queued jobs start normally again. */
export class CancelRestart {
  readonly #deps: RestartUseCaseDeps;

  constructor(deps: RestartUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity): Promise<Result<RestartView, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "manage", { kind: "system" });
    if (!allowed.ok) return allowed;
    const restart = control(this.#deps);
    return restart.ok ? restart.value.cancel() : restart;
  }
}
