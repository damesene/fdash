import { PathSegmentSchema, VfsPathSchema } from "@fdash-app/contracts";
import { labelFromDto, labelToDto } from "@fdash-app/core-api/wire";
import { err, type JobLabel, type Result } from "@fdash-app/domain";
import { z } from "zod";
import { defineVersionedFormat } from "../../storage/versioned-format.ts";
import { decodeColumn, encodeColumn } from "./job-codec.ts";

/*
 * The `label_json` column of the `jobs` table (schema 5, owner decision 2026-12-21): what a job
 * does, as data (domain `JobLabel`). Rows written before have only the text column `label`; they
 * read as a `text` label with that text. The shape belongs to this adapter; it equals the wire
 * form today, so the wire mapping converts it.
 */

const StoredItemsSchema = z.object({ names: z.array(PathSegmentSchema), count: z.int().nonnegative() });

const StoredLabelSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["copy", "move"]), items: StoredItemsSchema, target: VfsPathSchema.optional() }),
  z.object({ kind: z.literal("delete"), items: StoredItemsSchema }),
  z.object({ kind: z.literal("rename"), items: StoredItemsSchema, newName: PathSegmentSchema }),
  z.object({ kind: z.literal("newFolder"), items: StoredItemsSchema, target: VfsPathSchema }),
  // Version 2: upload jobs (ADR-0029).
  z.object({ kind: z.literal("upload"), items: StoredItemsSchema, target: VfsPathSchema }),
  // Version 3: download jobs (ADR-0033).
  z.object({ kind: z.literal("download"), items: StoredItemsSchema, fileName: PathSegmentSchema }),
  z.object({
    kind: z.literal("plugin"),
    pluginId: z.string(),
    commandId: z.string().optional(),
    title: z.string(),
    items: StoredItemsSchema.optional(),
  }),
  z.object({ kind: z.literal("text"), text: z.string() }),
]);

const LABEL_FORMAT = defineVersionedFormat({
  name: "job-label",
  schema: StoredLabelSchema,
  currentVersion: 3,
  migrations: {
    // 1 -> 2: the `upload` kind is new; every label of version 1 reads as it is.
    1: (document) => document,
    // 2 -> 3: the `download` kind is new; every label of version 2 reads as it is.
    2: (document) => document,
  },
});

/** The `label` and `label_json` values of a job's row: the text column only keeps a text label. */
export function labelColumns(label: JobLabel): { readonly text: string; readonly json: string } {
  return {
    text: label.kind === "text" ? label.text : "",
    json: encodeColumn(LABEL_FORMAT, labelToDto(label)),
  };
}

/** A row's label: from `label_json`, or the text of a row written before schema 5. */
export function labelFromColumns(text: string, json: string | null): Result<JobLabel, string> {
  if (json === null) return { ok: true, value: { kind: "text", text } };
  const stored = decodeColumn(LABEL_FORMAT, json);
  if (!stored.ok) return stored;
  const label = labelFromDto(stored.value);
  return label.ok ? label : err(`job-label: ${label.error.message}`);
}
