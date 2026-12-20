import {
  type DomainError,
  domainError,
  err,
  ok,
  operationSources,
  operationTargets,
  operationWrites,
  type Plan,
  type Result,
  type RootCapabilities,
  type RootKey,
  type UserIdentity,
  type VfsPath,
  validatePlan,
} from "@fdash/domain";
import type { JobDeps } from "./job-deps.ts";

/**
 * Asks the access policy for `read` on everything a plan reads and `write` on everything it
 * changes. The checks run together; the first refusal is returned. (A batch call on the policy is
 * left for per-path rules, G28: v1 allows everything.)
 */
export async function checkPlanAccess(
  deps: Pick<JobDeps, "access">,
  identity: UserIdentity,
  plan: Plan,
): Promise<Result<void, DomainError>> {
  const requests = new Map<string, { action: "read" | "write"; path: VfsPath }>();
  for (const operation of plan.operations) {
    for (const path of operationSources(operation))
      requests.set(`read ${path.toString()}`, { action: "read", path });
    for (const path of operationWrites(operation))
      requests.set(`write ${path.toString()}`, { action: "write", path });
  }
  const results = await Promise.all(
    [...requests.values()].map(({ action, path }) =>
      deps.access.check(identity, action, { kind: "path", path }),
    ),
  );
  return results.find((result) => !result.ok) ?? ok();
}

/** Pure validation (domain `validatePlan`) with the capabilities of every root the plan touches. */
export async function validateWithRoots(
  deps: Pick<JobDeps, "resolver" | "limits">,
  plan: Plan,
): Promise<Result<Plan, DomainError>> {
  const roots = new Map<RootKey, RootCapabilities>();
  for (const operation of plan.operations) {
    for (const path of [...operationSources(operation), ...operationWrites(operation)]) {
      if (roots.has(path.rootKey)) continue;
      const root = await deps.resolver.root(path);
      if (!root.ok) return root;
      roots.set(path.rootKey, root.value.capabilities);
    }
  }
  return validatePlan(plan, { roots, maxWriteFileBytes: deps.limits.maxWriteFileBytes });
}

/**
 * Checks that need I/O, done once here and again by the worker before every step: sources exist and
 * the folders receiving new items exist and are folders. An existing target is not an error: the
 * plan's conflict policy decides about it while the job runs.
 */
export async function checkPlanPaths(
  deps: Pick<JobDeps, "resolver">,
  plan: Plan,
): Promise<Result<void, DomainError>> {
  for (const operation of plan.operations) {
    for (const source of operationSources(operation)) {
      const exists = await stat(deps, source);
      if (!exists.ok) return exists;
    }
    for (const target of operationTargets(operation)) {
      const parent = target.parent();
      if (parent === undefined) continue;
      const folder = await stat(deps, parent);
      if (!folder.ok) return folder;
      if (folder.value !== "directory") {
        return err(
          domainError("NOT_A_DIRECTORY", "The target folder is not a folder", { path: parent.toString() }),
        );
      }
    }
  }
  return ok();
}

async function stat(deps: Pick<JobDeps, "resolver">, path: VfsPath): Promise<Result<string, DomainError>> {
  const provider = await deps.resolver.provider(path);
  if (!provider.ok) return provider;
  const entry = await provider.value.stat(path);
  return entry.ok ? ok(entry.value.kind) : entry;
}
