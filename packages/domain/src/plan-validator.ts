import { type DomainError, type DomainErrorCode, domainError } from "./errors.ts";
import type { RootId } from "./ids.ts";
import { mountChain, pathLineage } from "./mount.ts";
import { type Operation, operationSources, operationTargets, operationWrites } from "./operation.ts";
import { pathContains, pathKey } from "./path-key.ts";
import type { Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";
import type { RootCapabilities } from "./root.ts";
import type { VfsPath } from "./vfs-path.ts";

/** What the validator needs to know about the world. No I/O happens here. */
export interface PlanValidationContext {
  /** Every root the plan touches, mounted roots included (they are read-only in v1). */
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
 * operation removed (all compared with the root's case sensitivity), no root is moved, renamed or
 * deleted, and `writeFile` content is within limits. Paths in mounted roots depend on their source
 * file: removing it or an ancestor removes them, and reading from an archive that an earlier
 * operation writes is rejected. A plugin operation declares at least one output, and no output lies
 * inside one of its inputs.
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
  const written = new Set<string>();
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
      // A plugin operation's directory output is a write scope, which may be a root.
      if (path.isRoot && operation.type !== "pluginOperation") {
        add("VALIDATION_ERROR", "A root itself cannot be created, replaced or removed");
      }
    }
    checkOperation(operation, context, caseSensitive, add);

    for (const source of operationSources(operation)) {
      if (pathLineage(source).some((path) => removed.has(keyOf(path)))) {
        add("VALIDATION_ERROR", `'${source.toString()}' is removed by an earlier operation`);
      }
      for (const mount of mountChain(source)) {
        if (pathLineage(mount.source).some((path) => written.has(keyOf(path)))) {
          add("VALIDATION_ERROR", `Archive '${mount.source.toString()}' is changed by an earlier operation`);
        }
      }
    }

    for (const target of operationTargets(operation)) {
      const key = keyOf(target);
      const previous = targets.get(key);
      if (previous !== undefined) {
        add("CONFLICT", `Operation ${previous} already writes '${target.toString()}'`);
      } else {
        targets.set(key, index);
      }
    }
    for (const path of operationWrites(operation)) {
      written.add(keyOf(path));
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
    case "pluginOperation":
      if (operation.pluginId === "" || operation.operationId === "") {
        add("VALIDATION_ERROR", "A plugin operation names its plugin and operation");
      }
      if (operation.declaredOutputs.length === 0) {
        add("VALIDATION_ERROR", "A plugin operation declares at least one output");
      }
      for (const output of operation.declaredOutputs) {
        for (const input of operation.inputs) {
          if (pathContains(input, output, caseSensitive(input))) {
            add("CYCLE", `Output '${output.toString()}' lies inside input '${input.toString()}'`);
          }
        }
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
    case "pluginOperation":
      return [...operation.inputs, ...operation.declaredOutputs];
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
    case "pluginOperation":
      return [];
  }
}
