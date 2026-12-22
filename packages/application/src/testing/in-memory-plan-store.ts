import {
  type DomainError,
  domainError,
  err,
  ok,
  type Plan,
  type PlanId,
  type Result,
  type UserId,
} from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";
import type { PlanStore, StoredPlan } from "../ports/plan-store.ts";

/**
 * Simple plan store for use case tests: owner isolation and TTL from last access, no size caps. The
 * production store with caps and LRU eviction lives in `adapters-node`.
 */
export class InMemoryPlanStore implements PlanStore {
  readonly #clock: Clock;
  readonly #ttlMs: number;
  readonly #plans = new Map<PlanId, { plan: Plan; ownerId: UserId; lastAccess: number }>();

  constructor(clock: Clock, ttlMs = 30 * 60 * 1000) {
    this.#clock = clock;
    this.#ttlMs = ttlMs;
  }

  async put(plan: Plan, ownerId: UserId): Promise<StoredPlan> {
    const now = this.#clock.now();
    this.#plans.set(plan.id, { plan, ownerId, lastAccess: now });
    return { plan, expiresAt: now + this.#ttlMs };
  }

  async get(id: PlanId, ownerId: UserId): Promise<Result<StoredPlan, DomainError>> {
    const stored = this.#plans.get(id);
    const now = this.#clock.now();
    if (stored === undefined || stored.ownerId !== ownerId || now - stored.lastAccess > this.#ttlMs) {
      return err(domainError("PLAN_EXPIRED", "The plan expired or does not exist", { planId: id }));
    }
    stored.lastAccess = now;
    return ok({ plan: stored.plan, expiresAt: now + this.#ttlMs });
  }

  async delete(id: PlanId, ownerId: UserId): Promise<void> {
    if (this.#plans.get(id)?.ownerId === ownerId) {
      this.#plans.delete(id);
    }
  }

  async sweep(now: number): Promise<number> {
    let removed = 0;
    for (const [id, stored] of this.#plans) {
      if (now - stored.lastAccess > this.#ttlMs) {
        this.#plans.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}
