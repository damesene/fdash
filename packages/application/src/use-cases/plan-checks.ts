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
} from "@fdash-app/domain";
import type { PluginRegistry } from "../ports/plugin-registry.ts";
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

/**
 * Pure validation (domain `validatePlan`) with the capabilities of every root the plan touches and,
 * for `pluginOperation` steps, the output kinds the enabled plugins declare.
 */
export async function validateWithRoots(
  deps: Pick<JobDeps, "resolver" | "limits"> & { readonly plugins?: Pick<PluginRegistry, "operations"> },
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
  const kinds = new Map<string, "file" | "directory">();
  if (
    deps.plugins !== undefined &&
    plan.operations.some((operation) => operation.type === "pluginOperation")
  ) {
    const operations = await deps.plugins.operations();
    if (!operations.ok) return operations;
    for (const declared of operations.value)
      kinds.set(`${declared.pluginId}/${declared.operationId}`, declared.output);
  }
  return validatePlan(plan, {
    roots,
    maxWriteFileBytes: deps.limits.maxWriteFileBytes,
    pluginOutputKind: (pluginId, operationId) => kinds.get(`${pluginId}/${operationId}`),
  });
}

/** A plan checked like a submitted one: access, validation with the roots and plugins, paths. */
export async function checkedPlan(
  deps: Pick<JobDeps, "access" | "resolver" | "limits" | "plugins">,
  identity: UserIdentity,
  plan: Plan,
): Promise<Result<Plan, DomainError>> {
  const access = await checkPlanAccess(deps, identity, plan);
  if (!access.ok) return access;
  const valid = await validateWithRoots(deps, plan);
  if (!valid.ok) return valid;
  const paths = await checkPlanPaths(deps, valid.value);
  return paths.ok ? valid : paths;
}

/** Stats run at once while checking a plan's paths (a large selection names thousands). */
const PATH_CHECK_CONCURRENCY = 16;

/** What is checked about a path: it exists, it is a folder, or it is a folder or nothing yet. */
type PathCheck = "exists" | "folder" | "folderOrMissing";

/**
 * Checks that need I/O, done once here and again by the worker before every step: sources exist and
 * the folders receiving new items exist and are folders, unless an earlier `mkdir` of the plan
 * creates them (a folder tree). An existing target is not an error: the plan's conflict policy
 * decides about it while the job runs; but a folder to create where a file is cannot be decided
 * (`ALREADY_EXISTS`). Each path is looked at once (a copy of many files into one folder stats that
 * folder once), several at a time; the first problem in plan order is reported.
 */
export async function checkPlanPaths(
  deps: Pick<JobDeps, "resolver">,
  plan: Plan,
): Promise<Result<void, DomainError>> {
  const checks = new Map<string, { readonly path: VfsPath; readonly check: PathCheck }>();
  const created = new Set<string>();
  const add = (path: VfsPath, check: PathCheck) => {
    const key = `${check} ${path.toString()}`;
    if (!checks.has(key)) checks.set(key, { path, check });
  };
  for (const operation of plan.operations) {
    for (const source of operationSources(operation)) add(source, "exists");
    for (const target of operationTargets(operation)) {
      const parent = target.parent();
      if (parent !== undefined && !created.has(parent.toString())) add(parent, "folder");
    }
    if (operation.type === "mkdir") {
      add(operation.path, "folderOrMissing");
      created.add(operation.path.toString());
    }
  }
  const ordered = [...checks.values()];
  const kinds = await mapConcurrently(ordered, PATH_CHECK_CONCURRENCY, (check) => stat(deps, check.path));
  for (const [index, { path, check }] of ordered.entries()) {
    const kind = kinds[index];
    if (kind === undefined) continue;
    const problem = pathProblem(path, check, kind);
    if (problem !== undefined) return err(problem);
  }
  return ok();
}

function pathProblem(
  path: VfsPath,
  check: PathCheck,
  kind: Result<string, DomainError>,
): DomainError | undefined {
  if (check === "folderOrMissing") {
    if (!kind.ok) return kind.error.code === "NOT_FOUND" ? undefined : kind.error;
    return kind.value === "directory"
      ? undefined
      : domainError("ALREADY_EXISTS", "An item of that name exists and is not a folder", {
          path: path.toString(),
        });
  }
  if (!kind.ok) return kind.error;
  return check === "folder" && kind.value !== "directory"
    ? domainError("NOT_A_DIRECTORY", "The target folder is not a folder", { path: path.toString() })
    : undefined;
}

/** `work` on every item, at most `limit` at a time; results in the order of `items`. */
async function mapConcurrently<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

async function stat(deps: Pick<JobDeps, "resolver">, path: VfsPath): Promise<Result<string, DomainError>> {
  const provider = await deps.resolver.provider(path);
  if (!provider.ok) return provider;
  const entry = await provider.value.stat(path);
  return entry.ok ? ok(entry.value.kind) : entry;
}
