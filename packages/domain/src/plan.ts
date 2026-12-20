import type { ConflictPolicy } from "./conflict.ts";
import type { PlanId } from "./ids.ts";
import type { Operation } from "./operation.ts";

export type PlanOrigin = { readonly kind: "core" } | { readonly kind: "plugin"; readonly pluginId: string };

/** A validated list of operations with a conflict policy, executed as a job. */
export interface Plan {
  readonly id: PlanId;
  readonly title: string;
  readonly origin: PlanOrigin;
  readonly operations: readonly Operation[];
  readonly conflictPolicy: ConflictPolicy;
  /** True for every plugin plan and every plan containing a delete. */
  readonly requiresConfirmation: boolean;
}

export interface PlanInput {
  readonly id: PlanId;
  readonly title: string;
  readonly origin: PlanOrigin;
  readonly operations: readonly Operation[];
  readonly conflictPolicy: ConflictPolicy;
}

/** Creates a plan and derives `requiresConfirmation` so it can never be set inconsistently. */
export function createPlan(input: PlanInput): Plan {
  const requiresConfirmation =
    input.origin.kind === "plugin" || input.operations.some((op) => op.type === "delete");
  return {
    id: input.id,
    title: input.title,
    origin: input.origin,
    operations: Object.freeze([...input.operations]),
    conflictPolicy: input.conflictPolicy,
    requiresConfirmation,
  };
}

/**
 * Returns a copy of the plan without the operations at the given indexes (the user deselected them
 * in the preview). Indexes out of range are ignored by the caller's validation, not here.
 */
export function excludeOperations(plan: Plan, excluded: ReadonlySet<number>): Plan {
  return createPlan({
    id: plan.id,
    title: plan.title,
    origin: plan.origin,
    operations: plan.operations.filter((_, index) => !excluded.has(index)),
    conflictPolicy: plan.conflictPolicy,
  });
}
