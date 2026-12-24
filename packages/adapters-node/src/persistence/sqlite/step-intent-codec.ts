import type { StepIntent } from "@fdash-app/domain";
import { z } from "zod";
import { defineVersionedFormat } from "../../storage/versioned-format.ts";
import { decodeColumn, encodeColumn } from "./job-codec.ts";

/*
 * The `intent_json` column of `job_steps` (schema 7): what a step was about to do, kept while its
 * status is `started`.
 */

const StoredIntentSchema = z.object({
  source: z.object({
    kind: z.enum(["file", "directory", "symlink", "other"]),
    size: z.number().nonnegative().optional(),
    mtimeMs: z.number(),
    identity: z.string().optional(),
    born: z.string().optional(),
    bornUncertain: z.literal(true).optional(),
  }),
  lookalike: z.literal(true).optional(),
  emptied: z.literal(true).optional(),
  copied: z.literal(true).optional(),
  weak: z.literal(true).optional(),
});

const INTENT_FORMAT = defineVersionedFormat({
  name: "job-step-intent",
  schema: StoredIntentSchema,
  currentVersion: 1,
  migrations: {},
});

export function intentToColumn(intent: StepIntent): string {
  return encodeColumn(INTENT_FORMAT, { ...intent, source: { ...intent.source } });
}

/** The stored intent, or `undefined` when it cannot be read: the step then counts as not recorded. */
export function intentFromColumn(json: unknown): StepIntent | undefined {
  if (typeof json !== "string") return undefined;
  const stored = decodeColumn(INTENT_FORMAT, json);
  if (!stored.ok) return undefined;
  const { source, lookalike, emptied, copied, weak } = stored.value;
  return {
    source: {
      kind: source.kind,
      ...(source.size === undefined ? {} : { size: source.size }),
      mtimeMs: source.mtimeMs,
      ...(source.identity === undefined ? {} : { identity: source.identity }),
      ...(source.born === undefined ? {} : { born: source.born }),
      ...(source.bornUncertain === undefined ? {} : { bornUncertain: source.bornUncertain }),
    },
    ...(lookalike === undefined ? {} : { lookalike }),
    ...(emptied === undefined ? {} : { emptied }),
    ...(copied === undefined ? {} : { copied }),
    ...(weak === undefined ? {} : { weak }),
  };
}
