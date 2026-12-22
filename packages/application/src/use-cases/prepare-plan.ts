import {
  buildCreateFolderPlan,
  buildCreateFoldersPlan,
  buildDeletePlan,
  buildRenamePlan,
  buildTransferPlan,
  type ConflictPolicy,
  type DomainError,
  type EntryName,
  ok,
  type Plan,
  type PlanId,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import type { StoredPlan } from "../ports/plan-store.ts";
import type { JobDeps } from "./job-deps.ts";
import { checkPlanAccess, checkPlanPaths, validateWithRoots } from "./plan-checks.ts";

/** What the user asked for; each kind becomes a plan through the domain's plan builder. */
export type PlanRequest =
  | {
      readonly kind: "copy" | "move";
      readonly sources: readonly VfsPath[];
      readonly targetDir: VfsPath;
      readonly conflictPolicy: ConflictPolicy;
    }
  | { readonly kind: "mkdir"; readonly parent: VfsPath; readonly name: EntryName }
  /** A folder tree below `parent` in one job (folders dropped from the computer). */
  | {
      readonly kind: "folders";
      readonly parent: VfsPath;
      readonly folders: readonly (readonly EntryName[])[];
    }
  | { readonly kind: "rename"; readonly path: VfsPath; readonly newName: EntryName }
  | { readonly kind: "delete"; readonly paths: readonly VfsPath[] };

/**
 * Builds a plan for a core action (brief 5.3), checks access, validates it, checks that its paths
 * exist, and keeps it as a pending plan for preview and submission. Nothing changes on disk.
 */
export class PreparePlan {
  readonly #deps: JobDeps;

  constructor(deps: JobDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, request: PlanRequest): Promise<Result<StoredPlan, DomainError>> {
    const built = build(this.#deps.ids.next() as PlanId, request);
    if (!built.ok) return built;
    const allowed = await checkPlanAccess(this.#deps, identity, built.value);
    if (!allowed.ok) return allowed;
    const valid = await validateWithRoots(this.#deps, built.value);
    if (!valid.ok) return valid;
    const paths = await checkPlanPaths(this.#deps, valid.value);
    if (!paths.ok) return paths;
    return ok(await this.#deps.plans.put(valid.value, identity.id));
  }
}

function build(id: PlanId, request: PlanRequest): Result<Plan, DomainError> {
  switch (request.kind) {
    case "copy":
    case "move":
      return buildTransferPlan({ id, ...request });
    case "mkdir":
      return ok(buildCreateFolderPlan({ id, parent: request.parent, name: request.name }));
    case "folders":
      return buildCreateFoldersPlan({ id, parent: request.parent, folders: request.folders });
    case "rename":
      return buildRenamePlan({ id, path: request.path, newName: request.newName });
    case "delete":
      return buildDeletePlan({ id, paths: request.paths });
  }
}
