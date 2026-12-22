import type { DomainError, PlanId, Result, UserIdentity } from "@fdash-app/domain";
import type { StoredPlan } from "../ports/plan-store.ts";
import type { JobDeps } from "./job-deps.ts";

/** A pending plan of the user, for the preview (brief 9). Others' plans look expired. */
export class GetPlan {
  readonly #deps: Pick<JobDeps, "access" | "plans">;

  constructor(deps: Pick<JobDeps, "access" | "plans">) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: PlanId): Promise<Result<StoredPlan, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "read", {
      kind: "plan",
      planId: id,
      ownerId: identity.id,
    });
    if (!allowed.ok) return allowed;
    return this.#deps.plans.get(id, identity.id);
  }
}

/** Drops a pending plan the user decided not to run. Unknown ids are ignored. */
export class DiscardPlan {
  readonly #deps: Pick<JobDeps, "access" | "plans">;

  constructor(deps: Pick<JobDeps, "access" | "plans">) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: PlanId): Promise<Result<void, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "control", {
      kind: "plan",
      planId: id,
      ownerId: identity.id,
    });
    if (!allowed.ok) return allowed;
    await this.#deps.plans.delete(id, identity.id);
    return { ok: true, value: undefined };
  }
}
