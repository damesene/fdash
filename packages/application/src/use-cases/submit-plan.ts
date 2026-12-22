import {
  createPlanJob,
  type DomainError,
  domainError,
  err,
  excludeOperations,
  type JobId,
  ok,
  type PlanId,
  type Result,
  type UserIdentity,
} from "@fdash-app/domain";
import type { JobDeps, JobView } from "./job-deps.ts";
import { checkPlanAccess, checkPlanPaths, validateWithRoots } from "./plan-checks.ts";

/**
 * Turns a pending plan into a queued job (brief 9). Idempotent by plan id (ADR-0017, G38): the job
 * takes the plan's id, so submitting the same plan again returns the job created the first time,
 * also after the pending plan is gone. Access, validation and paths are checked again, because
 * rights and files may have changed since the preview.
 */
export class SubmitPlan {
  readonly #deps: JobDeps;

  constructor(deps: JobDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    planId: PlanId,
    excludedOperations: readonly number[] = [],
  ): Promise<Result<JobView, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "control", {
      kind: "plan",
      planId,
      ownerId: identity.id,
    });
    if (!allowed.ok) return allowed;
    const existing = await this.#deps.jobs.get(planId as string as JobId);
    if (existing.ok && existing.value.ownerId === identity.id) return ok({ job: existing.value });
    const stored = await this.#deps.plans.get(planId, identity.id);
    if (!stored.ok) return stored;
    const { plan } = stored.value;
    if (excludedOperations.some((index) => index < 0 || index >= plan.operations.length)) {
      return err(domainError("VALIDATION_ERROR", "An excluded operation index is out of range"));
    }
    const chosen =
      excludedOperations.length === 0 ? plan : excludeOperations(plan, new Set(excludedOperations));
    const access = await checkPlanAccess(this.#deps, identity, chosen);
    if (!access.ok) return access;
    const valid = await validateWithRoots(this.#deps, chosen);
    if (!valid.ok) return valid;
    const paths = await checkPlanPaths(this.#deps, valid.value);
    if (!paths.ok) return paths;
    const job = createPlanJob({
      id: planId as string as JobId,
      ownerId: identity.id,
      plan: valid.value,
      now: this.#deps.clock.now(),
    });
    // The scheduler saves the job, or answers the one a concurrent submission of this plan saved.
    const submitted = await this.#deps.scheduler.submit(job);
    if (!submitted.ok) return submitted;
    if (submitted.value.ownerId !== identity.id) {
      return err(domainError("PLAN_EXPIRED", "The plan expired or does not exist", { planId }));
    }
    await this.#deps.plans.delete(planId, identity.id);
    return ok({ job: submitted.value });
  }
}
