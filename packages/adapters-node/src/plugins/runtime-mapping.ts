import type { JobReport, PluginAction, PluginCommandContext, PluginPlanDraft } from "@fdash/application";
import type { pluginRuntime } from "@fdash/contracts";
import {
  type DomainError,
  type DomainErrorCode,
  domainError,
  type EntryName,
  err,
  type Operation,
  ok,
  parseProviderId,
  parseRootId,
  type Result,
  VfsPath,
} from "@fdash/domain";
import { fromSegmentDto, toSegmentDto } from "../wire/path-dto.ts";

/**
 * Core values to and from the plugin runtime interface (ADR-0023). Every adapter that talks to
 * plugin code (plugin host pool, job worker) maps here, so the rules exist once: paths are
 * validated with the domain rules, a plan's operations run as the plugin that proposed them, and
 * domain errors become runtime error codes.
 */

export function toRuntimePath(path: VfsPath): pluginRuntime.VfsPath {
  const segments = path.segments.map(toRuntimeSegment);
  const mount = path.mount;
  if (mount === undefined) return { rootId: path.rootId, mounts: [], segments };
  const source = toRuntimePath(mount.source);
  return {
    rootId: path.rootId,
    mounts: [...source.mounts, { source: source.segments, providerId: mount.providerId }],
    segments,
  };
}

export function fromRuntimePath(path: pluginRuntime.VfsPath): Result<VfsPath, DomainError> {
  const rootId = parseRootId(path.rootId);
  if (!rootId.ok) return rootId;
  let tree = VfsPath.root(rootId.value);
  for (const step of path.mounts) {
    const source = segmentsOf(step.source);
    if (!source.ok) return source;
    const providerId = parseProviderId(step.providerId);
    if (!providerId.ok) return providerId;
    const mounted = VfsPath.mountRoot({
      source: VfsPath.inTree(tree, source.value),
      providerId: providerId.value,
    });
    if (!mounted.ok) return mounted;
    tree = mounted.value;
  }
  const segments = segmentsOf(path.segments);
  return segments.ok ? ok(VfsPath.inTree(tree, segments.value)) : segments;
}

export function toRuntimeSegment(name: EntryName): pluginRuntime.PathSegment {
  const dto = toSegmentDto(name);
  return typeof dto === "string" ? { tag: "text", val: dto } : { tag: "bytes", val: dto.bytes };
}

export function fromRuntimeSegment(segment: pluginRuntime.PathSegment): Result<EntryName, DomainError> {
  return fromSegmentDto(segment.tag === "text" ? segment.val : { bytes: segment.val });
}

function segmentsOf(segments: readonly pluginRuntime.PathSegment[]): Result<EntryName[], DomainError> {
  const names: EntryName[] = [];
  for (const segment of segments) {
    const name = fromRuntimeSegment(segment);
    if (!name.ok) return name;
    names.push(name.value);
  }
  return ok(names);
}

function runtimePaths(paths: readonly pluginRuntime.VfsPath[]): Result<VfsPath[], DomainError> {
  const decoded: VfsPath[] = [];
  for (const path of paths) {
    const at = fromRuntimePath(path);
    if (!at.ok) return at;
    decoded.push(at.value);
  }
  return ok(decoded);
}

export function toRuntimeCommandRequest(
  commandId: string,
  context: PluginCommandContext,
): pluginRuntime.CommandRequest {
  return {
    commandId,
    selection: context.selection.map(toRuntimePath),
    ...(context.cwd === undefined ? {} : { cwd: toRuntimePath(context.cwd) }),
    layout: context.layout,
    pointer: context.pointer,
  };
}

/** A plan a plugin proposed; its operations run as `pluginId`. Paths are checked by the domain rules. */
export function fromRuntimePlan(
  plan: pluginRuntime.Plan,
  pluginId: string,
): Result<PluginPlanDraft, DomainError> {
  const operations: Operation[] = [];
  for (const operation of plan.operations) {
    const mapped = fromRuntimeOperation(operation, pluginId);
    if (!mapped.ok) return mapped;
    operations.push(mapped.value);
  }
  return ok({ title: plan.title, operations, conflictPolicy: plan.conflictPolicy });
}

function fromRuntimeOperation(
  operation: pluginRuntime.Operation,
  pluginId: string,
): Result<Operation, DomainError> {
  switch (operation.tag) {
    case "mkdir":
    case "delete": {
      const at = fromRuntimePath(operation.val.path);
      return at.ok ? ok({ type: operation.tag, path: at.value }) : at;
    }
    case "copy":
    case "move": {
      const from = fromRuntimePath(operation.val.from);
      if (!from.ok) return from;
      const to = fromRuntimePath(operation.val.to);
      return to.ok ? ok({ type: operation.tag, from: from.value, to: to.value }) : to;
    }
    case "rename": {
      const at = fromRuntimePath(operation.val.path);
      if (!at.ok) return at;
      const newName = fromRuntimeSegment(operation.val.newName);
      return newName.ok ? ok({ type: "rename", path: at.value, newName: newName.value }) : newName;
    }
    case "writeFile": {
      const at = fromRuntimePath(operation.val.path);
      if (!at.ok) return at;
      const { content } = operation.val;
      const bytes =
        content.tag === "text" ? Buffer.from(content.val, "utf8") : Buffer.from(content.val, "base64");
      return ok({ type: "writeFile", path: at.value, content: new Uint8Array(bytes) });
    }
    case "pluginOperation": {
      const inputs = runtimePaths(operation.val.inputs);
      if (!inputs.ok) return inputs;
      const outputs = runtimePaths(operation.val.declaredOutputs);
      if (!outputs.ok) return outputs;
      return ok({
        type: "pluginOperation",
        pluginId,
        operationId: operation.val.operationId,
        input: operation.val.input,
        inputs: inputs.value,
        declaredOutputs: outputs.value,
      });
    }
  }
}

/** What a command answered, in core terms; an invalid path or plan is the plugin's error. */
export function fromRuntimeAction(
  action: pluginRuntime.Action,
  pluginId: string,
): Result<PluginAction, DomainError> {
  switch (action.tag) {
    case "none":
      return ok({ type: "none" });
    case "showMessage":
      return ok({ type: "showMessage", level: action.val.level, text: action.val.text });
    case "openForm":
      return ok({ type: "openForm", title: action.val.title });
    case "startTask":
      return ok({
        type: "startTask",
        taskId: action.val.taskId,
        input: action.val.input,
        ...(action.val.label === undefined ? {} : { label: action.val.label }),
      });
    case "submitPlan": {
      const plan = fromRuntimePlan(action.val, pluginId);
      return plan.ok ? ok({ type: "submitPlan", plan: plan.value }) : asPluginError(plan.error, pluginId);
    }
    case "openPath": {
      const path = fromRuntimePath(action.val);
      return path.ok ? ok({ type: "openPath", path: path.value }) : asPluginError(path.error, pluginId);
    }
  }
}

type ReportRow = JobReport["rows"][number];

/**
 * A report a task returned. `rows` is free JSON in the interface: each row must be an object with
 * scalar cells; cells of unknown columns are dropped.
 */
export function fromRuntimeReport(
  report: pluginRuntime.Report,
  pluginId: string,
): Result<JobReport, DomainError> {
  if (!Array.isArray(report.rows)) {
    return err(domainError("PLUGIN_ERROR", "A report's rows must be a list", { pluginId }));
  }
  const ids = report.columns.map((column) => column.id);
  const rows: ReportRow[] = [];
  for (const raw of report.rows) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return err(domainError("PLUGIN_ERROR", "A report row must be an object", { pluginId }));
    }
    const row: Record<string, string | number | boolean | null> = {};
    for (const id of ids) {
      const cell = raw[id];
      if (cell === undefined) continue;
      if (cell !== null && typeof cell === "object") {
        return err(
          domainError("PLUGIN_ERROR", "A report cell must be text, a number or a boolean", { pluginId }),
        );
      }
      row[id] = cell;
    }
    rows.push(row);
  }
  return ok({
    ...(report.title === undefined ? {} : { title: report.title }),
    columns: report.columns.map((column) => ({ id: column.id, title: column.title, kind: column.kind })),
    rows,
  });
}

function asPluginError(error: DomainError, pluginId: string): Result<never, DomainError> {
  return err(
    domainError("PLUGIN_ERROR", `The plugin answered an invalid value: ${error.message}`, { pluginId }),
  );
}

const RUNTIME_CODES: Partial<Record<DomainErrorCode, pluginRuntime.ErrorCode>> = {
  NOT_FOUND: "notFound",
  ALREADY_EXISTS: "alreadyExists",
  NOT_A_DIRECTORY: "notADirectory",
  PERMISSION_DENIED: "permissionDenied",
  OUTSIDE_ROOT: "permissionDenied",
  INVALID_NAME: "invalidInput",
  VALIDATION_ERROR: "invalidInput",
  UNSUPPORTED: "unsupported",
  CANCELLED: "cancelled",
  IO_ERROR: "ioError",
};

/** A core failure as plugin code sees it. */
export function toRuntimeError(error: DomainError): pluginRuntime.PluginError {
  return { code: RUNTIME_CODES[error.code] ?? "pluginError", message: error.message };
}

/** A failure of plugin code (or of the link to it) as the core reports it. */
export function fromRuntimeError(error: pluginRuntime.PluginError, pluginId: string): DomainError {
  return domainError(error.code === "cancelled" ? "CANCELLED" : "PLUGIN_ERROR", error.message, {
    pluginId,
    reason: error.code,
  });
}
