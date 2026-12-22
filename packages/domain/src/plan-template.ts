import type { ConflictPolicy } from "./conflict.ts";
import { type DomainError, domainError } from "./errors.ts";
import type { JobId, PlanId, UserId } from "./ids.ts";
import { INITIAL_PROGRESS, type Job, type PlanTemplateDraft, type TemplateOperation } from "./job.ts";
import { MAX_DRAFT_SOURCES } from "./job-factory.ts";
import { createPlan, type Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

/**
 * Plan templates (ADR-0027, owner decision 2026-12-21): a plugin's command creates a job that waits
 * for Start, like a clipboard draft; Start runs its operations as a plan into the folder shown
 * then. The template is general: any plugin, any of its operations, outputs named below the folder
 * chosen at Start. It is used up by its first start, like a clipboard draft.
 */

/** Most operations a template holds, like the sources of a clipboard draft. */
export const MAX_TEMPLATE_OPERATIONS = MAX_DRAFT_SOURCES;

export interface PlanTemplateInput {
  readonly id: JobId;
  readonly ownerId: UserId;
  readonly pluginId: string;
  readonly pluginVersion: string;
  /** The plugin command that created it, when known (for the label). */
  readonly commandId?: string;
  readonly title: string;
  readonly operations: readonly TemplateOperation[];
  readonly conflictPolicy: ConflictPolicy;
  readonly now: number;
}

/** A new `draft` job holding a plan template; its label is the plugin's, with the template's title. */
export function createTemplateDraftJob(input: PlanTemplateInput): Result<Job, DomainError> {
  if (input.operations.length === 0) {
    return err(domainError("VALIDATION_ERROR", "A job waiting for Start needs at least one operation"));
  }
  if (input.operations.length > MAX_TEMPLATE_OPERATIONS) {
    return err(
      domainError(
        "VALIDATION_ERROR",
        `A job waiting for Start holds at most ${MAX_TEMPLATE_OPERATIONS} operations`,
        {
          limit: MAX_TEMPLATE_OPERATIONS,
          count: input.operations.length,
        },
      ),
    );
  }
  if (input.title.trim() === "") {
    return err(domainError("VALIDATION_ERROR", "A job waiting for Start needs a title"));
  }
  const draft: PlanTemplateDraft = {
    kind: "planTemplate",
    title: input.title,
    pluginId: input.pluginId,
    pluginVersion: input.pluginVersion,
    operations: input.operations,
    conflictPolicy: input.conflictPolicy,
  };
  return ok({
    id: input.id,
    kind: "plan",
    status: "draft",
    ownerId: input.ownerId,
    label: {
      kind: "plugin",
      pluginId: input.pluginId,
      ...(input.commandId === undefined ? {} : { commandId: input.commandId }),
      title: input.title,
    },
    draft,
    progress: INITIAL_PROGRESS,
    createdAt: input.now,
    attempt: 1,
  });
}

/**
 * The plan Start runs: the template's operations as `pluginOperation`s of its plugin, each output
 * resolved below `targetDir`. The plan is validated by the caller like any plugin plan.
 */
export function materializeTemplate(template: PlanTemplateDraft, id: PlanId, targetDir: VfsPath): Plan {
  return createPlan({
    id,
    title: template.title,
    origin: { kind: "plugin", pluginId: template.pluginId },
    operations: template.operations.map((operation) => ({
      type: "pluginOperation",
      pluginId: template.pluginId,
      operationId: operation.operationId,
      input: operation.input,
      inputs: operation.inputs,
      declaredOutputs: operation.declaredOutputs.map((names) =>
        VfsPath.inTree(targetDir, [...targetDir.segments, ...names]),
      ),
    })),
    conflictPolicy: template.conflictPolicy,
  });
}
