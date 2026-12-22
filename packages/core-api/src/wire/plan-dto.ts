import { createHash } from "node:crypto";
import type { OperationDto, PlanDto } from "@fdash-app/contracts";
import {
  createPlan,
  type DomainError,
  domainError,
  err,
  type Operation,
  ok,
  type Plan,
  type PlanId,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import { fromPathDto, fromSegmentDto, toPathDto, toSegmentDto } from "./path-dto.ts";

/**
 * Domain plan to wire form and back, for the HTTP transport, WebSocket events and the worker IPC.
 * A `writeFile` operation travels as its size and SHA-256 digest only (P-13): its content reaches
 * the worker on a binary stream and is passed to `planFromDto` by operation index. The stored
 * `plan_json` column keeps the content (`job-codec.ts`).
 */
type JsonDto = Extract<OperationDto, { type: "pluginOperation" }>["input"];

/** `writeFile` contents of a plan by operation index (the bytes the wire form leaves out). */
export type WriteFileContents = ReadonlyMap<number, Uint8Array>;

const NO_CONTENTS: WriteFileContents = new Map();

/** Digests by content: a job's plan is mapped on every `job.updated`, its content hashed once. */
const digests = new WeakMap<Uint8Array, string>();

/** The SHA-256 digest of `writeFile` content as lowercase hex, the form plan DTOs carry. */
export function writeFileDigest(content: Uint8Array): string {
  const known = digests.get(content);
  if (known !== undefined) return known;
  const digest = createHash("sha256").update(content).digest("hex");
  digests.set(content, digest);
  return digest;
}

export function planToDto(plan: Plan, expiresAt?: number): PlanDto {
  return {
    id: plan.id,
    title: plan.title,
    origin: plan.origin,
    operations: plan.operations.map(operationToDto),
    conflictPolicy: plan.conflictPolicy,
    requiresConfirmation: plan.requiresConfirmation,
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

/**
 * A wire plan as a domain plan; `requiresConfirmation` is derived again from the origin. Each
 * `writeFile` operation needs its content in `contents`, of the size and digest the plan names.
 */
export function planFromDto(
  dto: Pick<PlanDto, "id" | "title" | "origin" | "operations" | "conflictPolicy">,
  contents: WriteFileContents = NO_CONTENTS,
): Result<Plan, DomainError> {
  const operations: Operation[] = [];
  for (const [index, operation] of dto.operations.entries()) {
    const decoded = operationFromDto(operation, contents.get(index));
    if (!decoded.ok) return decoded;
    operations.push(decoded.value);
  }
  return ok(
    createPlan({
      id: dto.id as PlanId,
      title: dto.title,
      origin: dto.origin,
      operations,
      conflictPolicy: dto.conflictPolicy,
    }),
  );
}

export function operationToDto(operation: Operation): OperationDto {
  switch (operation.type) {
    case "mkdir":
    case "delete":
      return { type: operation.type, path: toPathDto(operation.path) };
    case "copy":
    case "move":
      return { type: operation.type, from: toPathDto(operation.from), to: toPathDto(operation.to) };
    case "rename":
      return { type: "rename", path: toPathDto(operation.path), newName: toSegmentDto(operation.newName) };
    case "writeFile":
      return {
        type: "writeFile",
        path: toPathDto(operation.path),
        size: operation.content.byteLength,
        sha256: writeFileDigest(operation.content),
      };
    case "pluginOperation":
      return {
        type: "pluginOperation",
        pluginId: operation.pluginId,
        operationId: operation.operationId,
        // Domain `JsonValue` has readonly arrays and objects; the wire type is their mutable twin.
        input: operation.input as JsonDto,
        inputs: operation.inputs.map(toPathDto),
        declaredOutputs: operation.declaredOutputs.map(toPathDto),
      };
  }
}

/** A wire operation as a domain one; a `writeFile` operation needs `content` matching the DTO. */
export function operationFromDto(dto: OperationDto, content?: Uint8Array): Result<Operation, DomainError> {
  switch (dto.type) {
    case "mkdir":
    case "delete": {
      const at = fromPathDto(dto.path);
      return at.ok ? ok({ type: dto.type, path: at.value }) : at;
    }
    case "copy":
    case "move": {
      const from = fromPathDto(dto.from);
      if (!from.ok) return from;
      const to = fromPathDto(dto.to);
      return to.ok ? ok({ type: dto.type, from: from.value, to: to.value }) : to;
    }
    case "rename": {
      const at = fromPathDto(dto.path);
      if (!at.ok) return at;
      const newName = fromSegmentDto(dto.newName);
      return newName.ok ? ok({ type: "rename", path: at.value, newName: newName.value }) : newName;
    }
    case "writeFile": {
      const at = fromPathDto(dto.path);
      if (!at.ok) return at;
      const checked = checkWriteFileContent(dto, content);
      return checked.ok ? ok({ type: "writeFile", path: at.value, content: checked.value }) : checked;
    }
    case "pluginOperation": {
      const inputs = pathsFromDto(dto.inputs);
      if (!inputs.ok) return inputs;
      const outputs = pathsFromDto(dto.declaredOutputs);
      if (!outputs.ok) return outputs;
      return ok({
        type: "pluginOperation",
        pluginId: dto.pluginId,
        operationId: dto.operationId,
        input: dto.input,
        inputs: inputs.value,
        declaredOutputs: outputs.value,
      });
    }
  }
}

export function pathsFromDto(
  dtos: readonly Parameters<typeof fromPathDto>[0][],
): Result<VfsPath[], DomainError> {
  const decoded: VfsPath[] = [];
  for (const dto of dtos) {
    const path = fromPathDto(dto);
    if (!path.ok) return path;
    decoded.push(path.value);
  }
  return ok(decoded);
}

function checkWriteFileContent(
  dto: Extract<OperationDto, { type: "writeFile" }>,
  content: Uint8Array | undefined,
): Result<Uint8Array, DomainError> {
  if (content === undefined) {
    return err(domainError("PROTOCOL_ERROR", "The content of a writeFile operation is missing"));
  }
  if (content.byteLength !== dto.size || writeFileDigest(content) !== dto.sha256) {
    return err(
      domainError("PROTOCOL_ERROR", "The content of a writeFile operation does not match its digest", {
        expectedSize: dto.size,
        actualSize: content.byteLength,
      }),
    );
  }
  return ok(content);
}
