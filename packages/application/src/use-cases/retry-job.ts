import {
  buildRetryPlan,
  checkRetryable,
  createPlanJob,
  type DomainError,
  type JobId,
  ok,
  operationSources,
  type Plan,
  type PlanId,
  type Result,
  removesSource,
  type UserIdentity,
} from "@fdash/domain";
import type { JobDeps, JobView } from "./job-deps.ts";
import { ownJob } from "./job-queries.ts";
import { checkPlanAccess, checkPlanPaths, validateWithRoots } from "./plan-checks.ts";

/**
 * Retry of a failed job (owner decision 2026-12-21): a new job runs the failed job's plan again,
 * checked like a submitted plan (rights, roots, plugins, paths may have changed, so a plugin plan
 * whose inputs are gone fails here with the reason). The failed job stays in the history marked
 * `retriedAs`. Operations that removed their source and recorded a finished step are left out, and
 * the conflict policy follows domain `retryConflictPolicy` (`ask` and `rename` become `skip`), so
 * items the failed run finished are not done again.
 *
 * Idempotent per failed job: a job retried already answers the job its retry created.
 */
export class RetryJob {
  readonly #deps: JobDeps;

  constructor(deps: JobDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId): Promise<Result<JobView, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    const failed = own.value.job;
    if (failed.retriedAs !== undefined) {
      const earlier = await ownJob(this.#deps, identity, failed.retriedAs, "read");
      if (earlier.ok) return earlier;
    }
    const plan = checkRetryable(failed);
    if (!plan.ok) return plan;
    const done = await this.#finishedOperations(id, plan.value);
    if (!done.ok) return done;
    const retryId = this.#deps.ids.next();
    const built = buildRetryPlan(plan.value, retryId as PlanId, done.value);
    if (!built.ok) return built;
    const access = await checkPlanAccess(this.#deps, identity, built.value);
    if (!access.ok) return access;
    const valid = await validateWithRoots(this.#deps, built.value);
    if (!valid.ok) return valid;
    const paths = await checkPlanPaths(this.#deps, valid.value);
    if (!paths.ok) return paths;
    const job = createPlanJob({
      id: retryId as JobId,
      ownerId: identity.id,
      plan: valid.value,
      now: this.#deps.clock.now(),
    });
    const retried = await this.#deps.scheduler.retry(id, job);
    return retried.ok ? ok({ job: retried.value }) : retried;
  }

  /**
   * Indexes of operations the failed run finished and that cannot run again: they removed their
   * source (move, rename, delete), recorded a finished step and their sources are gone now.
   */
  async #finishedOperations(id: JobId, plan: Plan): Promise<Result<ReadonlySet<number>, DomainError>> {
    const refs = await this.#deps.jobs.completedStepRefs(id);
    if (!refs.ok) return refs;
    const stepped = new Set([...refs.value].map((ref) => Number(ref.slice(0, ref.indexOf(":")))));
    const done = new Set<number>();
    for (const [index, operation] of plan.operations.entries()) {
      if (!stepped.has(index) || !removesSource(operation)) continue;
      const present = await Promise.all(operationSources(operation).map((path) => this.#exists(path)));
      if (present.every((exists) => !exists)) done.add(index);
    }
    return ok(done);
  }

  async #exists(path: Parameters<JobDeps["resolver"]["provider"]>[0]): Promise<boolean> {
    const provider = await this.#deps.resolver.provider(path);
    if (!provider.ok) return true;
    const entry = await provider.value.stat(path);
    return entry.ok || entry.error.code !== "NOT_FOUND";
  }
}
