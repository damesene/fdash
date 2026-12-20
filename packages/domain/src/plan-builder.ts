import type { ConflictPolicy } from "./conflict.ts";
import type { EntryName } from "./entry-name.ts";
import { displayName } from "./entry-name.ts";
import { type DomainError, domainError } from "./errors.ts";
import type { PlanId } from "./ids.ts";
import type { Operation } from "./operation.ts";
import { createPlan, type Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";
import type { VfsPath } from "./vfs-path.ts";

/**
 * Builders for the plans of core user actions. They only shape operations; checks that need no I/O
 * are done by `validatePlan`, checks that need I/O by use cases and again by the worker.
 */

export interface TransferPlanInput {
  readonly id: PlanId;
  readonly kind: "copy" | "move";
  readonly sources: readonly VfsPath[];
  readonly targetDir: VfsPath;
  readonly conflictPolicy: ConflictPolicy;
}

export function buildTransferPlan(input: TransferPlanInput): Result<Plan, DomainError> {
  if (input.sources.length === 0) {
    return err(domainError("VALIDATION_ERROR", "Nothing to transfer"));
  }
  const operations: Operation[] = [];
  for (const from of input.sources) {
    const name = from.name;
    if (name === undefined) {
      return err(
        domainError("VALIDATION_ERROR", "A root cannot be copied or moved as an item", {
          path: from.toString(),
        }),
      );
    }
    operations.push({ type: input.kind, from, to: input.targetDir.child(name) });
  }
  const verb = input.kind === "copy" ? "Copy" : "Move";
  return ok(
    createPlan({
      id: input.id,
      title: `${verb} ${describeItems(input.sources)} to ${input.targetDir.toString()}`,
      origin: { kind: "core" },
      operations,
      conflictPolicy: input.conflictPolicy,
    }),
  );
}

export function buildCreateFolderPlan(input: {
  readonly id: PlanId;
  readonly parent: VfsPath;
  readonly name: EntryName;
}): Plan {
  return createPlan({
    id: input.id,
    title: `Create folder "${displayName(input.name)}"`,
    origin: { kind: "core" },
    operations: [{ type: "mkdir", path: input.parent.child(input.name) }],
    conflictPolicy: "ask",
  });
}

export function buildRenamePlan(input: {
  readonly id: PlanId;
  readonly path: VfsPath;
  readonly newName: EntryName;
}): Result<Plan, DomainError> {
  const current = input.path.name;
  if (current === undefined) {
    return err(domainError("VALIDATION_ERROR", "A root cannot be renamed"));
  }
  if (current === input.newName) {
    return err(domainError("VALIDATION_ERROR", "The new name equals the current name"));
  }
  return ok(
    createPlan({
      id: input.id,
      title: `Rename "${displayName(current)}" to "${displayName(input.newName)}"`,
      origin: { kind: "core" },
      operations: [{ type: "rename", path: input.path, newName: input.newName }],
      conflictPolicy: "ask",
    }),
  );
}

export function buildDeletePlan(input: {
  readonly id: PlanId;
  readonly paths: readonly VfsPath[];
}): Result<Plan, DomainError> {
  if (input.paths.length === 0) {
    return err(domainError("VALIDATION_ERROR", "Nothing to delete"));
  }
  return ok(
    createPlan({
      id: input.id,
      title: `Delete ${describeItems(input.paths)}`,
      origin: { kind: "core" },
      operations: input.paths.map((path) => ({ type: "delete", path })),
      conflictPolicy: "skip",
    }),
  );
}

function describeItems(paths: readonly VfsPath[]): string {
  const [first] = paths;
  if (paths.length === 1 && first !== undefined) {
    return `"${first.name === undefined ? first.toString() : displayName(first.name)}"`;
  }
  return `${paths.length} items`;
}
