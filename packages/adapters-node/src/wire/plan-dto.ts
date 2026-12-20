import type { OperationDto, PlanDto } from "@fdash/contracts";
import {
  createPlan,
  type DomainError,
  type Operation,
  ok,
  type Plan,
  type PlanId,
  type Result,
  type VfsPath,
} from "@fdash/domain";
import { fromPathDto, fromSegmentDto, toPathDto, toSegmentDto } from "./path-dto.ts";

/**
 * Domain plan to wire form and back. Shared by the HTTP transport, the worker IPC and the stored
 * `plan_json` column (whose versioned schema has the same operation shape).
 */
type JsonDto = Extract<OperationDto, { type: "pluginOperation" }>["input"];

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

/** A wire plan as a domain plan; `requiresConfirmation` is derived again from the origin. */
export function planFromDto(
  dto: Pick<PlanDto, "id" | "title" | "origin" | "operations" | "conflictPolicy">,
): Result<Plan, DomainError> {
  const operations: Operation[] = [];
  for (const operation of dto.operations) {
    const decoded = operationFromDto(operation);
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
        contentBase64: Buffer.from(operation.content).toString("base64"),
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

export function operationFromDto(dto: OperationDto): Result<Operation, DomainError> {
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
      return at.ok
        ? ok({
            type: "writeFile",
            path: at.value,
            content: new Uint8Array(Buffer.from(dto.contentBase64, "base64")),
          })
        : at;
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
