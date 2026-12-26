import { z } from "zod";
import { VfsPathSchema } from "../common.ts";

/** A file as the supervisor saw it when a scan was asked for; the scan fails when it is another one by its end. */
export const ScannedFileSchema = z.object({
  path: VfsPathSchema,
  size: z.int().nonnegative(),
  mtimeMs: z.number(),
  identity: z.string().optional(),
});

/** Steps of a file (`stepBytes` each, the last one shorter), from the first up to but not including `to`. */
export const TextStepRangeSchema = z.object({ from: z.int().nonnegative(), to: z.int().positive() });
/** Bytes of a file, from the first up to but not including `to`. */
export const TextByteRangeSchema = z.object({ from: z.int().nonnegative(), to: z.int().nonnegative() });

/** The most ranges of steps one scan counts; the supervisor asks again for the rest. */
export const MAX_TEXT_STEP_RANGES = 1000;

/** Which matches a search answers. */
export const TextWantedSchema = z.discriminatedUnion("type", [
  /** The first ones, in order; answered with `textMatches`. */
  z.object({ type: z.literal("first"), limit: z.int().positive() }),
  /** The last ones, the very last first; answered with `textMatches`. */
  z.object({ type: z.literal("last"), limit: z.int().positive() }),
  /** How many each part of the file has; answered with `textParts`. */
  z.object({ type: z.literal("parts"), partBytes: z.int().positive() }),
]);

/** What a scan of a text file looks for (ADR-0051). */
export const TextScanSchema = z.discriminatedUnion("type", [
  /** Counts the line breaks of these steps, in this order, and answers them with `textSteps`. */
  z.object({
    type: z.literal("count"),
    steps: z.array(TextStepRangeSchema).min(1).max(MAX_TEXT_STEP_RANGES),
  }),
  /** Where the `nth` line break in `within` ends (the first is 1); answered with `textPlace`. */
  z.object({ type: z.literal("break"), within: TextByteRangeSchema, nth: z.int().positive() }),
  /**
   * The line breaks that end in `within`, and where the last of them ends; when there is none, where the last one in
   * `before` does. Answered with `textPlace`.
   */
  z.object({
    type: z.literal("lineStart"),
    within: TextByteRangeSchema,
    before: TextByteRangeSchema.optional(),
  }),
  /** The matches of a text that begin in `within`. A scan that goes forward answers `textSteps` too. */
  z.object({
    type: z.literal("matches"),
    query: z.string().min(1),
    matchCase: z.boolean(),
    within: TextByteRangeSchema,
    wanted: TextWantedSchema,
  }),
]);

/** Bytes a text scan has read so far; at most four a second. */
export const TextProgressSchema = z.object({ type: z.literal("textProgress"), read: z.int().nonnegative() });

/** The line breaks in each step a text scan read whole, from the step `first` on. */
export const TextStepsSchema = z.object({
  type: z.literal("textSteps"),
  first: z.int().nonnegative(),
  breaks: z.array(z.int().nonnegative()).min(1),
  /** Where the last of these steps ends, and a digest of the bytes just before it. */
  end: z.int().nonnegative(),
  digest: z.string().min(1),
  /** With the last step of the file: whether its last line ends without a line break. */
  open: z.boolean().optional(),
});

/** The answer of a scan for a place: the line breaks passed, and where the one looked for ends. */
export const TextPlaceSchema = z.object({
  type: z.literal("textPlace"),
  breaks: z.int().nonnegative(),
  byte: z.int().nonnegative().optional(),
});

/** A match in bytes of the file. */
export const TextMatchSchema = z.object({ byte: z.int().nonnegative(), bytes: z.int().positive() });

/** Matches as they are found, in the order the scan was asked for. */
export const TextMatchesSchema = z.object({
  type: z.literal("textMatches"),
  matches: z.array(TextMatchSchema).min(1).max(1000),
});

/** How many matches begin in the part of the file that begins at `byte`. */
export const TextPartSchema = z.object({ byte: z.int().nonnegative(), matches: z.int().positive() });

/** How many matches begin in these parts of the file, in order; those without any are left out. */
export const TextPartsSchema = z.object({
  type: z.literal("textParts"),
  parts: z.array(TextPartSchema).min(1),
});
