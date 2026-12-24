import {
  buildRetryPlan,
  checkRetryable,
  createPlanJob,
  type DomainError,
  type Entry,
  type Job,
  type JobId,
  type Operation,
  ok,
  type Plan,
  type PlanId,
  type RecordedOutcome,
  type Result,
  remainingPlan,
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
 * what is left of it checked like a submitted plan (rights, roots, plugins, paths may have changed, so
 * a plugin plan whose inputs are gone fails here with the reason). The failed job stays in the history
 * marked `retriedAs`. The new job gets every step the failed one recorded and goes on after them as a
 * resumed job does: nothing that ended is done again, and what was begun is finished only with the
 * same proof. The conflict policy follows domain `retryConflictPolicy` (`ask` and `rename` become
 * `skip`).
 *
 * Idempotent per failed job: a job retried already, also by a request at the same moment, answers the
 * job its retry created.
 */
export class RetryJob {
  readonly #deps: JobDeps;

  constructor(deps: JobDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId): Promise<Result<JobView, DomainError>> {
    const own = await ownJob(this.#deps, identity, id, "control");
    if (!own.ok) return own;
    const earlier = await this.#earlierRetry(identity, id);
    if (earlier !== undefined) return earlier;
    const retried = await this.#retry(identity, own.value.job);
    // A request at the same moment may have been first, and its job may have moved the files already.
    return retried.ok ? retried : ((await this.#earlierRetry(identity, id)) ?? retried);
  }

  async #retry(identity: UserIdentity, failed: Job): Promise<Result<JobView, DomainError>> {
    const { id } = failed;
    const plan = checkRetryable(failed);
    if (!plan.ok) return plan;
    const ended = await this.#endedOperations(id, plan.value);
    if (!ended.ok) return ended;
    const retryId = this.#deps.ids.next();
    const whole = buildRetryPlan(plan.value, retryId as PlanId);
    const remaining = remainingPlan(whole, ended.value);
    if (!remaining.ok) return remaining;
    const valid = await checkedPlan(this.#deps, identity, remaining.value);
    if (!valid.ok) return valid;
    const job = createPlanJob({
      id: retryId as JobId,
      ownerId: identity.id,
      plan: whole,
      now: this.#deps.clock.now(),
      label: failed.label,
      attempt: failed.attempt + 1,
    });
    const retried = await this.#deps.scheduler.retry(id, job);
    return retried.ok ? ok({ job: retried.value }) : retried;
  }

  /** The job an earlier retry of `id` created, unless there is none (any more). */
  async #earlierRetry(identity: UserIdentity, id: JobId): Promise<Result<JobView, DomainError> | undefined> {
    const failed = await ownJob(this.#deps, identity, id, "control");
    if (!failed.ok || failed.value.job.retriedAs === undefined) return undefined;
    const earlier = await ownJob(this.#deps, identity, failed.value.job.retriedAs, "read");
    return earlier.ok ? earlier : undefined;
  }

  /**
   * Indexes of operations with nothing left to do: they ended, or left their source gone in a way that
   * shows they did it. Their sources need no check; the retry's worker judges the steps again itself.
   */
  async #endedOperations(id: JobId, plan: Plan): Promise<Result<ReadonlySet<number>, DomainError>> {
    const recorded = new Map<StepRef, RecordedOutcome>();
    const walked = await forEachRecordedStep(this.#deps.jobs, id, (step) => {
      // Only the step of a whole operation (`<index>:`) tells that all of it was done.
      if (step.ref.endsWith(":")) recorded.set(step.ref, step);
    });
    if (!walked.ok) return walked;
    const ended = new Set<number>();
    for (const [index, operation] of plan.operations.entries()) {
      const outcome = recorded.get(stepRef(index, []));
      if (outcome?.status === "done" || outcome?.status === "skipped") ended.add(index);
      else if (await this.#leftNothing(operation, outcome)) ended.add(index);
    }
    return ok(ended);
  }

  /**
   * Whether an operation that removes its source did it without its worker reporting it: what it
   * recorded before the step is found at the target (`stepLanded`). A source gone for another reason
   * shows nothing. A delete of a missing item has nothing left to do.
   */
  async #leftNothing(operation: Operation, outcome: RecordedOutcome | undefined): Promise<boolean> {
    if (operation.type === "delete") return (await this.#entry(operation.path)) === "missing";
    if (operation.type !== "move" && operation.type !== "rename") return false;
    if (outcome?.status !== "started") return false;
    const source = await this.#entry(operation.type === "move" ? operation.from : operation.path);
    const target = await this.#entry(outcome.target);
    if (source === "unknown" || typeof target !== "object") return false;
    return source === "missing"
      ? stepLanded(outcome.intent, target, undefined)
      : wasRenamed(outcome.intent, target, source);
  }

  async #entry(path: VfsPath): Promise<Entry | "missing" | "unknown"> {
    const provider = await this.#deps.resolver.provider(path);
    if (!provider.ok) return "unknown";
    const entry = await provider.value.stat(path);
    if (entry.ok) return entry.value;
    return entry.error.code === "NOT_FOUND" ? "missing" : "unknown";
  }
}
