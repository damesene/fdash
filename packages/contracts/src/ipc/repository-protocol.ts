import { z } from "zod";
import { IndexPackageSchema, PluginIndexSchema } from "../plugins/plugin-index.ts";
import { MAX_STREAM_ID } from "./link-frames.ts";

/**
 * The link between the core and the process that reads the index of a plugin repository or downloads one
 * package (ADR-0047): one request, one answer, then the process ends. It is the only part of fdash that talks
 * to a repository; it writes no files. A package travels as a byte stream that ends only when its size and its
 * checksum are right.
 */

/** Why a repository or a package cannot be had. */
export const RepositoryProblemSchema = z.enum([
  /** The server answered, and has no such file for us (404, or it asks who we are). */
  "notAvailable",
  /** No answer: no connection, an unknown host, a refused certificate, too slow. */
  "unreachable",
  /** The server answered with a failure of its own. */
  "serverError",
  /** An address fdash does not go to: not `https:`, or too many redirects. */
  "refusedAddress",
  /** The index is no JSON, or not one of an index. */
  "invalidIndex",
  /** The index has a format this fdash does not know. */
  "unknownFormat",
  /** The index is over its limit. */
  "tooLarge",
  /** The package has another size than the index says. */
  "wrongSize",
  /** The package has other bytes than the index says. */
  "wrongChecksum",
  /** The transfer ended before its end. */
  "interrupted",
]);

/**
 * The one origin (`http://127.0.0.1:4711`) that may be reached without `https:`. Only the tests of fdash set it
 * (`FDASH_TEST_PLUGIN_REPOSITORY`), and only for this machine itself.
 */
const TestOriginSchema = z
  .string()
  .regex(/^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/)
  .optional();

/** The core's only message. */
export const RepositoryRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("readIndex"),
    url: z.string().min(1).max(2000),
    /** The `ETag` of the index the core has: an index that did not change is not sent again. */
    etag: z.string().max(500).optional(),
    testOrigin: TestOriginSchema,
  }),
  z.object({ type: z.literal("download"), package: IndexPackageSchema, testOrigin: TestOriginSchema }),
]);

/** What the process answers. */
export const RepositoryAnswerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("index"),
    index: PluginIndexSchema,
    etag: z.string().max(500).optional(),
  }),
  /** The index is the one the core has. */
  z.object({ type: z.literal("unchanged") }),
  /** The bytes of the package follow. */
  z.object({ type: z.literal("package"), stream: z.number().int().min(1).max(MAX_STREAM_ID) }),
  /** Also after `package`, when the rest cannot be had. `detail` is for the log. */
  z.object({
    type: z.literal("failed"),
    problem: RepositoryProblemSchema,
    detail: z.string().max(1000).optional(),
  }),
]);
