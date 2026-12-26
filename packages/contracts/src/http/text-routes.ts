import { z } from "zod";
import {
  CapabilityQuery,
  PluginFileUrlQuery,
  PluginFileUrlResponseSchema,
  PluginIdParams,
} from "../plugins/plugin-dto.ts";
import type { RouteContract } from "./route.ts";
import {
  TEXT_QUERY_MAX_LENGTH,
  TextEncodingSchema,
  TextLinesItemSchema,
  TextMatchesItemSchema,
} from "./text-scans.ts";

/** A place or a number of bytes in a query. */
const ByteTextSchema = z.string().regex(/^(?:0|[1-9][0-9]{0,14})$/);
/** The number of a line in a query; the first one is 1. */
const LineTextSchema = z.string().regex(/^[1-9][0-9]{0,14}$/);

/** Search and line numbers of large text files, for a page that shows a part of one (ADR-0051, API 6.3.0). */
export const textRoutes = {
  /**
   * A capability for the two routes below, for one file, as `pluginFileUrl` is one for its content: for an enabled
   * plugin whose manifest grants `permissions.fs: "read"`, a file the caller may read. Neither token does the work
   * of the other.
   */
  pluginTextUrl: {
    method: "GET",
    path: "/plugins/:id/text-url",
    params: PluginIdParams,
    query: PluginFileUrlQuery,
    response: PluginFileUrlResponseSchema,
    mutating: false,
  },
  /**
   * The line that holds the byte `byte`, or the start of the line number `line`: exactly one of them. A number past
   * the end answers the last line. A line feed at the end of the file starts no further line. The answer is a stream
   * of JSON lines (`TextLinesItemSchema`), `line` and then `end` the last of them; whoever closes it ends the scan.
   * Headers as `capabilityContent`.
   */
  textLines: {
    method: "GET",
    path: "/fs/text/lines",
    query: CapabilityQuery.extend({
      encoding: TextEncodingSchema,
      byte: ByteTextSchema.optional(),
      line: LineTextSchema.optional(),
    }),
    response: null,
    items: TextLinesItemSchema,
    mutating: false,
    streaming: "response",
    identity: "none",
  },
  /**
   * The places where the text `query` is found, of those that begin at `from` (the beginning) or later and before
   * `to` (the end): the first `limit` of them, or with `direction=back` the last ones, the very last first. With `limit=0` how
   * many there are in each part of the file. `query` is plain text without a line break; case is ignored unless
   * `matchCase=true`. Matches do not overlap. The answer is a stream as that of `textLines`, of
   * `TextMatchesItemSchema`.
   */
  textMatches: {
    method: "GET",
    path: "/fs/text/matches",
    query: CapabilityQuery.extend({
      encoding: TextEncodingSchema,
      query: z
        .string()
        .min(1)
        .max(TEXT_QUERY_MAX_LENGTH)
        .regex(/^[^\r\n]+$/),
      matchCase: z.enum(["true", "false"]).optional(),
      from: ByteTextSchema.optional(),
      to: ByteTextSchema.optional(),
      direction: z.enum(["forward", "back"]).optional(),
      /** At most `TEXT_MATCHES_MAX`. */
      limit: z.string().regex(/^(?:0|[1-9][0-9]{0,4})$/),
    }),
    response: null,
    items: TextMatchesItemSchema,
    mutating: false,
    streaming: "response",
    identity: "none",
  },
} as const satisfies Record<string, RouteContract>;
