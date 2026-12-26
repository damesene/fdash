import { z } from "zod";
import { ErrorBodySchema } from "../common.ts";

/**
 * How the bytes of a text file are read (ADR-0051). The page that shows the text names it: the core does not guess.
 * A line ends with a line feed in each of them.
 */
export const TextEncodingSchema = z.enum(["utf-8", "windows-1252", "utf-16le", "utf-16be"]);

/** All scans that may run wait: this one starts when one of them has ended. */
const WaitingSchema = z.object({ type: z.literal("waiting") });
/** How much of what has to be read was read, in bytes; at most four a second. */
const ProgressSchema = z.object({
  type: z.literal("progress"),
  read: z.int().nonnegative(),
  of: z.int().nonnegative(),
});
/**
 * Why the scan ended without its answer, always the last line. With `details.reason` `sourceChanged` the file was
 * changed meanwhile, other than by growing: ask again.
 */
const FailedSchema = z.object({ type: z.literal("error"), error: ErrorBodySchema });

/** One line of the answer of `GET /fs/text/lines`, in which every line is a JSON value. */
export const TextLinesItemSchema = z.discriminatedUnion("type", [
  WaitingSchema,
  ProgressSchema,
  z.object({
    type: z.literal("line"),
    /** The first line is 1. */
    line: z.int().positive(),
    /** Where it starts. */
    byte: z.int().nonnegative(),
    /** How many lines the file has, once all of it was counted. */
    lines: z.int().positive().optional(),
  }),
  /** `size`: the size of the file that was looked at. */
  z.object({ type: z.literal("end"), size: z.int().nonnegative() }),
  FailedSchema,
]);

/** The longest text to search for, in characters. */
export const TEXT_QUERY_MAX_LENGTH = 1000;
/** The most matches one answer of `GET /fs/text/matches` has. */
export const TEXT_MATCHES_MAX = 10_000;

/** One line of the answer of `GET /fs/text/matches`, in which every line is a JSON value. */
export const TextMatchesItemSchema = z.discriminatedUnion("type", [
  WaitingSchema,
  ProgressSchema,
  /** A match: where it begins, and how many bytes of the file it has. */
  z.object({ type: z.literal("match"), byte: z.int().nonnegative(), bytes: z.int().positive() }),
  /**
   * With `limit=0`: how many matches begin in a part of the file, which begins at `byte` and has `bytes` bytes. Parts come
   * in order; one without a match does not.
   */
  z.object({
    type: z.literal("part"),
    byte: z.int().nonnegative(),
    bytes: z.int().positive(),
    matches: z.int().positive(),
  }),
  /** `size`: the size of the file that was looked at. `matches`: with `limit=0`, how many there are. */
  z.object({
    type: z.literal("end"),
    size: z.int().nonnegative(),
    matches: z.int().nonnegative().optional(),
  }),
  FailedSchema,
]);

/** What the addresses of the routes that take the token of `pluginTextUrl` begin with. */
export const TEXT_ROUTES_PATH = "/fs/text";

export type TextEncodingDto = z.infer<typeof TextEncodingSchema>;
export type TextLinesItem = z.infer<typeof TextLinesItemSchema>;
export type TextMatchesItem = z.infer<typeof TextMatchesItemSchema>;
