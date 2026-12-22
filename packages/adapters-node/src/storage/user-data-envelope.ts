import type { Revisioned, UserDataItem } from "@fdash-app/application";
import type { UserDataDefinition } from "@fdash-app/contracts";
import { z } from "zod";

/** The content of one user's key, as the store works with it. */
export type StoredContent =
  | { readonly shape: "document"; readonly document: Revisioned<unknown> }
  | {
      readonly shape: "collection";
      readonly items: readonly UserDataItem[];
      /** The last revision given to an item of this file. */
      readonly lastRevision: number;
    };

/** What a stored file holds (ADR-0032): `value` is checked with the key's declaration. */
const EnvelopeSchema = z.object({
  schemaVersion: z.int().positive(),
  revision: z.int().nonnegative(),
  value: z.unknown(),
});

const StoredItemSchema = z.object({
  id: z.string().min(1),
  revision: z.int().positive(),
  updatedAt: z.int().nonnegative(),
  value: z.unknown(),
});

export type DecodedEnvelope =
  | { readonly status: "current"; readonly content: StoredContent }
  /** Written by an older format (or before the store existed): moved aside, never migrated. */
  | { readonly status: "older"; readonly storedVersion: number }
  | { readonly status: "invalid"; readonly message: string };

/**
 * Reads a stored file's JSON. A `schemaVersion` below the declaration's (a missing one counts as 0)
 * is `older`; a newer one, a broken envelope or a value the declaration refuses is `invalid`.
 */
export function decodeEnvelope(definition: UserDataDefinition, raw: unknown): DecodedEnvelope {
  const version =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as { schemaVersion?: unknown }).schemaVersion
      : undefined;
  const stored = typeof version === "number" && Number.isInteger(version) ? version : 0;
  if (stored < definition.schemaVersion) return { status: "older", storedVersion: stored };
  if (stored > definition.schemaVersion) {
    return {
      status: "invalid",
      message: `schemaVersion ${stored} is newer than this fdash build reads (${definition.schemaVersion})`,
    };
  }
  const envelope = EnvelopeSchema.safeParse(raw);
  if (!envelope.success) return { status: "invalid", message: issues(envelope.error) };
  const { revision, value } = envelope.data;
  if (definition.shape === "document") {
    const checked = definition.schema.safeParse(value);
    return checked.success
      ? { status: "current", content: { shape: "document", document: { value: checked.data, revision } } }
      : { status: "invalid", message: issues(checked.error, "value") };
  }
  const items = z.array(StoredItemSchema).safeParse(value);
  if (!items.success) return { status: "invalid", message: issues(items.error, "value") };
  const decoded: UserDataItem[] = [];
  for (const [index, item] of items.data.entries()) {
    const checked = definition.schema.safeParse(item.value);
    if (!checked.success)
      return { status: "invalid", message: issues(checked.error, `value.${index}.value`) };
    decoded.push({ ...item, value: checked.data });
  }
  return { status: "current", content: { shape: "collection", items: decoded, lastRevision: revision } };
}

function issues(error: z.ZodError, prefix?: string): string {
  return error.issues
    .map((issue) => {
      const path = [...(prefix === undefined ? [] : [prefix]), ...issue.path.map(String)].join(".");
      return `${path || "(root)"}: ${issue.message}`;
    })
    .join("; ");
}
