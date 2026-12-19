import type { DomainError, Plan, PlanId, Result, UserId } from "@fdash/domain";

/**
 * Pending plans between building and submission. In memory by design: lost on restart.
 *
 * Promises:
 * - A plan is visible only to its owner; for anyone else, and for unknown or expired ids, `get`
 *   returns `PLAN_EXPIRED`.
 * - Expiry is measured from the last access (`put` or `get`), using the configured TTL.
 * - When the per-user count or the total size cap is exceeded, least recently used plans are
 *   evicted. Pending plans hold no locks and block nothing.
 */
export interface PlanStore {
  put(plan: Plan, ownerId: UserId): Promise<void>;
  get(id: PlanId, ownerId: UserId): Promise<Result<Plan, DomainError>>;
  /** Removes a plan; unknown ids are ignored. */
  delete(id: PlanId, ownerId: UserId): Promise<void>;
  /** Removes expired plans as of `now` (ms since the epoch); returns how many were removed. */
  sweep(now: number): Promise<number>;
}
