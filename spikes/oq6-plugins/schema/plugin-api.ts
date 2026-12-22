/**
 * The spike plugin API defined once, in zod (the way `@fdash-app/contracts` defines every wire format).
 * `generate-wit.ts` turns it into WIT; TypeScript types come from `z.infer`. Names in `meta({ id })`
 * become WIT type names.
 */
import { z } from "zod";

export const EntrySchema = z
  .object({ name: z.string(), size: z.number().int().nonnegative(), isDir: z.boolean() })
  .meta({ id: "entry", description: "One directory entry given to the plan function." });

export const OpKindSchema = z.enum(["mkdir", "move"]).meta({ id: "op-kind" });

export const OperationSchema = z
  .object({ kind: OpKindSchema, source: z.array(z.string()), target: z.array(z.string()) })
  .meta({ id: "operation", description: "One plan operation; paths are segment lists (ADR-0004)." });

export const ImageInfoSchema = z
  .object({
    format: z.string(),
    width: z.number().int().min(0).max(0xffffffff),
    height: z.number().int().min(0).max(0xffffffff),
  })
  .meta({ id: "image-info" });

/** Bytes have no zod or JSON Schema type; the spike marks them with `meta({ wit: "list<u8>" })`. */
const Bytes = z.string().meta({ wit: "list<u8>", description: "Binary data (Uint8Array in TypeScript)." });
const Handle = z.number().int().min(0).max(0xffffffff);

/** The function table, like FRAME_RPC: params (named, in order) and result per function. */
export const PLUGIN_API = {
  ping: { params: z.object({ n: Handle }), result: Handle },
  hashBegin: { params: z.object({}), result: Handle },
  hashUpdate: { params: z.object({ handle: Handle, chunk: Bytes }), result: undefined },
  hashFinish: { params: z.object({ handle: Handle }), result: z.string() },
  imageInfo: { params: z.object({ header: Bytes }), result: ImageInfoSchema.optional() },
  plan: { params: z.object({ entries: z.array(EntrySchema) }), result: z.array(OperationSchema) },
  planJson: { params: z.object({ entries: z.string() }), result: z.string() },
} as const;

export type Entry = z.infer<typeof EntrySchema>;
export type Operation = z.infer<typeof OperationSchema>;
export type ImageInfo = z.infer<typeof ImageInfoSchema>;
