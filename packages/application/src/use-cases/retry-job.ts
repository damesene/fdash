import {
  type BegunStep,
  buildRetryPlan,
  carriedSteps,
  checkRetryable,
  createPlanJob,
  type DomainError,
  type Entry,
  type JobId,
  ok,
  operationSources,
  type Plan,
  type PlanId,
  type RecordedOutcome,
  type Result,
  removesSource,
  type StepRef,
  stepLanded,
  stepRef,
  type UserIdentity,
  type VfsPath,
  wasRenamed,
} from "@fdash-app/domain";
import { forEachRecordedStep } from "../jobs/recorded-steps.ts";
import type { JobDeps, JobView } from "./job-deps.ts";
import { ownJob } from "./job-queries.ts";
import { checkedPlan } from "./plan-checks.ts";

/**
 * Retry of a failed job (owner decision 2026-12-21): a new job runs the failed job's plan again,
 * checked like a submitted plan (rights, roots, plugins, paths may have changed, so a plugin plan
 * whose inputs are gone fails here with the reason). The failed job stays in the history marked
 * `retriedAs`. Operations that removed their source and recorded a finished step are left out, and
 * the conflict policy follows domain `retryConflictPolicy` (`ask` and `rename` become `skip`), so
 * items the failed run finished are not done again. What it began and did not end goes to the new job
 * with its records (domain `carriedSteps`), so a file it copied for a move and did not remove yet is
 * finished with the same proof a resumed job needs, and not left in both places.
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
    const before = await this.#recordsOf(id, plan.value);
    if (!before.ok) return before;
    const { done, begun } = before.value;
    const retryId = this.#deps.ids.next();
    const built = buildRetryPlan(plan.value, retryId as PlanId, done);
    if (!built.ok) return built;
    const valid = await checkedPlan(this.#deps, identity, built.value);
    if (!valid.ok) return valid;
    const job = createPlanJob({
      id: retryId as JobId,
      ownerId: identity.id,
      plan: valid.value,
      now: this.#deps.clock.now(),
      // The retry shares its failed job's label, also when it leaves out items done already.
      label: failed.label,
    });
    const retried = await this.#deps.scheduler.retry(id, job, carriedSteps(plan.value, done, begun));
    return retried.ok ? ok({ job: retried.value }) : retried;
  }

  /** The operations the failed run finished, and the steps it began and did not end. */
  async #recordsOf(
    id: JobId,
    plan: Plan,
  ): Promise<
    Result<{ readonly done: ReadonlySet<number>; readonly begun: readonly BegunStep[] }, DomainError>
  > {
    const whole = new Map<StepRef, RecordedOutcome>();
    // At most a group of files and the folders around them, unlike the steps that ended.
    const begun: BegunStep[] = [];
    const walked = await forEachRecordedStep(this.#deps.jobs, id, (step) => {
      // Only the step of a whole operation (`<index>:`) tells that all of it was done.
      if (step.ref.endsWith(":")) whole.set(step.ref, step);
      if (step.status === "started") begun.push(step);
    });
    if (!walked.ok) return walked;
    return ok({ done: await this.#finishedOperations(plan, whole), begun });
  }

  /**
   * Indexes of operations the failed run finished and that must not run again, because they removed
   * their source (move, rename, delete). That the run did it is shown by the operation's own recorded
   * end, also when its source's path holds an item again: a later step put it there, and moving or
   * deleting that one would lose it. When the worker ended before it could report the operation, what
   * it recorded before the step and finds at the target shows it (`stepLanded`). A source gone for
   * another reason is not taken for done. A delete of a missing item has nothing left to do.
   */
  async #finishedOperations(
    plan: Plan,
    recorded: ReadonlyMap<StepRef, RecordedOutcome>,
  ): Promise<ReadonlySet<number>> {
    const done = new Set<number>();
    for (const [index, operation] of plan.operations.entries()) {
      if (!removesSource(operation)) continue;
      const outcome = recorded.get(stepRef(index, []));
      if (outcome?.status === "done") {
        done.add(index);
        continue;
      }
      if (outcome === undefined && operation.type !== "delete") continue;
      const [source] = await Promise.all(operationSources(operation).map((path) => this.#entry(path)));
      if (source === undefined || source === "unknown") continue;
      const entry = source === "missing" ? undefined : source;
      if (operation.type === "delete") {
        if (entry === undefined) done.add(index);
        continue;
      }
      if (outcome?.status !== "started") continue;
      const target = await this.#entry(outcome.target);
      if (typeof target !== "object") continue;
      const moved =
        entry === undefined
          ? stepLanded(outcome.intent, target, entry)
          : wasRenamed(outcome.intent, target, entry);
      if (moved) done.add(index);
    }
    return done;
  }

  async #entry(path: VfsPath): Promise<Entry | "missing" | "unknown"> {
    const provider = await this.#deps.resolver.provider(path);
    if (!provider.ok) return "unknown";
    const entry = await provider.value.stat(path);
    if (entry.ok) return entry.value;
    return entry.error.code === "NOT_FOUND" ? "missing" : "unknown";
  }
}
