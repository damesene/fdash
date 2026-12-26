import { z } from "zod";
import { ErrorBodySchema, FileTimeSchema, PathSegmentSchema, VfsPathSchema } from "../common.ts";

/** Which entry of its part: the first one is 0. */
const AtSchema = z.int().nonnegative();

/**
 * Some of a folder's entries, as columns of the same length: the entry `n` is what they hold at `n`. What few entries have
 * stands only where it is, by the number of the entry.
 */
const PartSchema = z.object({
  type: z.literal("part"),
  names: z.array(PathSegmentSchema).min(1),
  /** One letter for each entry: `f`ile, `d`irectory, `s`ymlink or `o`ther. */
  kinds: z.string().regex(/^[fdso]+$/),
  /** `null`: it has none, as a folder. */
  sizes: z.array(z.int().nonnegative().nullable()),
  /** Modification times. */
  times: z.array(FileTimeSchema),
  /** POSIX permissions; absent where the root has none. */
  modes: z.array(z.int().nonnegative()).optional(),
  hidden: z.array(AtSchema).optional(),
  /** Of names that are not valid UTF-8: as `displayName` of an entry. */
  displayNames: z.array(z.object({ at: AtSchema, name: z.string().min(1) })).optional(),
  /** Where symlinks lead, when that is inside the root. */
  targets: z.array(z.object({ at: AtSchema, path: VfsPathSchema })).optional(),
  /** As `childCount` of an entry. */
  childCounts: z.array(z.object({ at: AtSchema, count: z.int().nonnegative() })).optional(),
});

/**
 * What a listing has, in short: two answers with the same one have the same entries. Opaque to clients. A core that ran
 * out of time to count the children of folders calls a listing the same without their numbers.
 */
export const ListingTagSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** One line of the answer of `GET /fs/list/parts`, in which every line is a JSON value (ADR-0057). */
export const ListingItemSchema = z.discriminatedUnion("type", [
  /** The first line: the folder that is listed. */
  z.object({ type: z.literal("start"), path: VfsPathSchema }),
  PartSchema,
  /** The last line of a listing that is complete, and how many entries it has. */
  z.object({ type: z.literal("end"), count: z.int().nonnegative(), tag: ListingTagSchema }),
  /** The only line: the listing is still the one of `known`. */
  z.object({ type: z.literal("same"), tag: ListingTagSchema }),
  /** The last line of a listing that failed on the way: what came before is not the folder. */
  z.object({ type: z.literal("error"), error: ErrorBodySchema }),
]);

export type ListingItem = z.infer<typeof ListingItemSchema>;
export type ListingPart = z.infer<typeof PartSchema>;
