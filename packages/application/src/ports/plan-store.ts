import type { DomainError, Plan, PlanId, Result, UserId } from "@fdash-app/domain";

/** A pending plan and when it expires (ms since the epoch), as of the last access. */
export interface StoredPlan {
  readonly plan: Plan;
  readonly expiresAt: number;
}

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
  /** Stores a plan; returns when it expires unless accessed again (F-21, the DTO's `expiresAt`). */
  put(plan: Plan, ownerId: UserId): Promise<StoredPlan>;
  get(id: PlanId, ownerId: UserId): Promise<Result<StoredPlan, DomainError>>;
  /** Removes a plan; unknown ids are ignored. */
  delete(id: PlanId, ownerId: UserId): Promise<void>;
  /** Removes expired plans as of `now` (ms since the epoch); returns how many were removed. */
  sweep(now: number): Promise<number>;
}
