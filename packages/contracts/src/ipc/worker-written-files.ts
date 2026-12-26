import { z } from "zod";
import { VfsPathSchema } from "../common.ts";

/** What a worker gets besides the plan for the files that the plan writes or edits. */

/**
 * Where the content of one `writeFile` operation comes (P-13, protocol 6): the plan names only its
 * size and digest; the supervisor writes the bytes on binary stream `stream` right after `start`.
 */
export const WriteFileStreamSchema = z.object({
  operationIndex: z.int().nonnegative(),
  stream: z.int().nonnegative(),
});

export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/** Bytes of a file by their digest (domain `FilePart`). */
const WorkerFilePartSchema = z.object({
  offset: z.int().nonnegative(),
  length: z.int().nonnegative(),
  sha256: Sha256Schema,
});

/**
 * How the worker makes the edit that operation `operationIndex` is (a `writeFile` with `edit`, ADR-0049; protocol
 * 18). The new bytes come on the stream of the operation, those of every `new` piece one after the other.
 */
export const WorkerFileEditSchema = z.object({
  operationIndex: z.int().nonnegative(),
  expected: z.object({
    size: z.int().nonnegative(),
    mtimeMs: z.int(),
    parts: z.array(WorkerFilePartSchema),
  }),
  pieces: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("old"),
        offset: z.int().nonnegative(),
        length: z.int().nonnegative(),
      }),
      z.object({ kind: z.literal("new"), length: z.int().nonnegative() }),
      z.object({ kind: z.literal("zeros"), length: z.int().nonnegative() }),
      z.object({ kind: z.literal("file"), path: VfsPathSchema, part: WorkerFilePartSchema }),
    ]),
  ),
  /** The user agreed that a file with several names is separated from the others. */
  separateLinks: z.boolean(),
});
