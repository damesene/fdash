import { type DomainError, type DomainErrorCode, domainError } from "./errors.ts";
import type { RootId } from "./ids.ts";
import { type Operation, operationTarget, operationWrites } from "./operation.ts";
import { pathContains, pathKey } from "./path-key.ts";
import type { Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";
import type { RootCapabilities } from "./root.ts";
import type { VfsPath } from "./vfs-path.ts";

/** What the validator needs to know about the world. No I/O happens here. */
export interface PlanValidationContext {
  readonly roots: ReadonlyMap<RootId, RootCapabilities>;
  /** Maximum size of `writeFile` content in bytes. */
  readonly maxWriteFileBytes: number;
}

/** One problem found in a plan. */
export interface PlanIssue {
  readonly operationIndex: number;
  readonly code: DomainErrorCode;
  readonly message: string;
}

/**
 * Pure checks of a plan: roots exist and are writable where written, no directory is copied or moved
 * into itself, no two operations write the same target, no operation uses a path that an earlier
 * operation removed (all compared with the root's case sensitivity), no root is moved, renamed or deleted, and `writeFile` content is within limits.
 *
 * On failure returns `VALIDATION_ERROR` with every issue in `details.issues`, so a preview can show
 * them all at once.
 */
export function validatePlan(plan: Plan, context: PlanValidationContext): Result<Plan, DomainError> {
  const issues: PlanIssue[] = [];
  if (plan.operations.length === 0) {
    issues.push({ operationIndex: -1, code: "VALIDATION_ERROR", message: "The plan has no operations" });
  }

  const targets = new Map<string, number>();
  const removed = new Set<string>();
  // Unknown roots are reported separately; treat them as case-sensitive here.
  const caseSensitive = (path: VfsPath): boolean => context.roots.get(path.rootId)?.caseSensitive ?? true;
  const keyOf = (path: VfsPath): string => pathKey(path, caseSensitive(path));

  plan.operations.forEach((operation, index) => {
    const add = (code: DomainErrorCode, message: string): void => {
      issues.push({ operationIndex: index, code, message });
    };

    for (const path of operationPaths(operation)) {
      if (!context.roots.has(path.rootId)) {
        add("NOT_FOUND", `Unknown root '${path.rootId}'`);
      }
    }
    for (const path of operationWrites(operation)) {
      if (context.roots.get(path.rootId)?.writable === false) {
        add("ROOT_READ_ONLY", `Root '${path.rootId}' is read-only`);
      }
      if (path.isRoot) {
        add("VALIDATION_ERROR", "A root itself cannot be created, replaced or removed");
      }
    }
    checkOperation(operation, context, caseSensitive, add);

    for (const source of operationSources(operation)) {
      if (isInsideRemoved(source, removed, keyOf)) {
        add("VALIDATION_ERROR", `'${source.toString()}' is removed by an earlier operation`);
      }
    }

    const target = operationTarget(operation);
    if (target !== undefined) {
      const key = keyOf(target);
      const previous = targets.get(key);
      if (previous !== undefined) {
        add("CONFLICT", `Operation ${previous} already writes '${target.toString()}'`);
      } else {
        targets.set(key, index);
      }
    }
    for (const path of operationRemoves(operation)) {
      removed.add(keyOf(path));
    }
  });

  return issues.length === 0
    ? ok(plan)
    : err(domainError("VALIDATION_ERROR", "The plan is not valid", { issues }));
}

function checkOperation(
  operation: Operation,
  context: PlanValidationContext,
  caseSensitive: (path: VfsPath) => boolean,
  add: (code: DomainErrorCode, message: string) => void,
): void {
  switch (operation.type) {
    case "copy":
    case "move":
      if (pathContains(operation.from, operation.to, caseSensitive(operation.from))) {
        add("CYCLE", `'${operation.from.toString()}' cannot be ${operation.type}d into itself`);
      }
      return;
    case "rename":
      if (operation.path.name === operation.newName) {
        add("VALIDATION_ERROR", "The new name equals the current name");
      }
      return;
    case "writeFile":
      if (operation.content.byteLength > context.maxWriteFileBytes) {
        add(
          "VALIDATION_ERROR",
          `Content of ${operation.content.byteLength} bytes exceeds the limit of ${context.maxWriteFileBytes}`,
        );
      }
      return;
    case "mkdir":
    case "delete":
      return;
  }
}

function operationPaths(operation: Operation): readonly VfsPath[] {
  switch (operation.type) {
    case "copy":
    case "move":
      return [operation.from, operation.to];
    case "mkdir":
    case "rename":
    case "delete":
    case "writeFile":
      return [operation.path];
  }
}

/** Paths an operation reads from or acts upon as an existing item. */
function operationSources(operation: Operation): readonly VfsPath[] {
  switch (operation.type) {
    case "copy":
    case "move":
      return [operation.from];
    case "rename":
    case "delete":
      return [operation.path];
    case "mkdir":
    case "writeFile":
      return [];
  }
}

/** Paths that no longer exist after the operation. */
function operationRemoves(operation: Operation): readonly VfsPath[] {
  switch (operation.type) {
    case "move":
      return [operation.from];
    case "rename":
    case "delete":
      return [operation.path];
    case "copy":
    case "mkdir":
    case "writeFile":
      return [];
  }
}

function isInsideRemoved(
  path: VfsPath,
  removed: ReadonlySet<string>,
  keyOf: (path: VfsPath) => string,
): boolean {
  for (let current: VfsPath | undefined = path; current !== undefined; current = current.parent()) {
    if (removed.has(keyOf(current))) {
      return true;
    }
  }
  return false;
}
