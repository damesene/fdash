import { PathSegmentSchema, VfsPathSchema } from "@fdash/contracts";
import { type EntryName, err, type JobDraft, ok, type Result, type TemplateOperation } from "@fdash/domain";
import { z } from "zod";
import { defineVersionedFormat } from "../../storage/versioned-format.ts";
import { fromSegmentDto, toPathDto, toSegmentDto } from "../../wire/path-dto.ts";
import { pathsFromDto } from "../../wire/plan-dto.ts";
import { ConflictPolicy } from "./job-codec.ts";

/*
 * The `draft_json` column of the `jobs` table (ADR-0018): what a job waiting for Start holds. A
 * clipboard draft (`transfer`) or a plugin's plan template (`planTemplate`, ADR-0027).
 */

const StoredTransferSchema = z.object({
  kind: z.literal("transfer"),
  mode: z.enum(["copy", "cut"]),
  sources: z.array(VfsPathSchema),
});

const StoredTemplateSchema = z.object({
  kind: z.literal("planTemplate"),
  title: z.string(),
  pluginId: z.string(),
  pluginVersion: z.string(),
  operations: z.array(
    z.object({
      operationId: z.string(),
      input: z.json(),
      inputs: z.array(VfsPathSchema),
      declaredOutputs: z.array(z.array(PathSegmentSchema)),
    }),
  ),
  conflictPolicy: ConflictPolicy,
});

const StoredDraftSchema = z.discriminatedUnion("kind", [StoredTransferSchema, StoredTemplateSchema]);
type StoredDraft = z.output<typeof StoredDraftSchema>;

export const DRAFT_FORMAT = defineVersionedFormat({
  name: "job-draft",
  schema: StoredDraftSchema,
  currentVersion: 2,
  migrations: {
    // 1 -> 2: drafts gained a kind (ADR-0027); every draft before was a clipboard draft.
    1: (document) => ({ kind: "transfer", ...(document as object) }),
  },
});

export function draftToStored(draft: JobDraft): StoredDraft {
  if (draft.kind === "transfer") {
    return { kind: "transfer", mode: draft.mode, sources: draft.sources.map(toPathDto) };
  }
  return {
    kind: "planTemplate",
    title: draft.title,
    pluginId: draft.pluginId,
    pluginVersion: draft.pluginVersion,
    operations: draft.operations.map((operation) => ({
      operationId: operation.operationId,
      input: operation.input as z.core.util.JSONType,
      inputs: operation.inputs.map(toPathDto),
      declaredOutputs: operation.declaredOutputs.map((names) => names.map(toSegmentDto)),
    })),
    conflictPolicy: draft.conflictPolicy,
  };
}

export function draftFromStored(stored: StoredDraft): Result<JobDraft, string> {
  if (stored.kind === "transfer") {
    const sources = pathsFromDto(stored.sources);
    return sources.ok
      ? ok({ kind: "transfer", mode: stored.mode, sources: sources.value })
      : err(`job-draft: ${sources.error.message}`);
  }
  const operations: TemplateOperation[] = [];
  for (const operation of stored.operations) {
    const inputs = pathsFromDto(operation.inputs);
    if (!inputs.ok) return err(`job-draft: ${inputs.error.message}`);
    const outputs: EntryName[][] = [];
    for (const names of operation.declaredOutputs) {
      const decoded: EntryName[] = [];
      for (const segment of names) {
        const name = fromSegmentDto(segment);
        if (!name.ok) return err(`job-draft: ${name.error.message}`);
        decoded.push(name.value);
      }
      outputs.push(decoded);
    }
    operations.push({
      operationId: operation.operationId,
      input: operation.input,
      inputs: inputs.value,
      declaredOutputs: outputs,
    });
  }
  return ok({
    kind: "planTemplate",
    title: stored.title,
    pluginId: stored.pluginId,
    pluginVersion: stored.pluginVersion,
    operations,
    conflictPolicy: stored.conflictPolicy,
  });
}
