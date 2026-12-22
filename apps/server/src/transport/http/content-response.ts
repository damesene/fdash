import { Readable } from "node:stream";
import { ByteSourceError, type ContentRange, type FileContent } from "@fdash/application";
import { type DomainError, displayName, domainError, err, ok, type Result } from "@fdash/domain";
import type { FastifyReply, FastifyRequest } from "fastify";
import { contentDisposition, inlineContentType } from "./content-headers.ts";
import { parseRange } from "./http-range.ts";
import { type HttpContext, sendError } from "./register-route.ts";

/** Reads the file content a response sends: whole, or the range `pick` chooses from the size. */
export type ContentReader = (
  pick: (size: number) => Result<ContentRange | undefined, DomainError>,
) => Promise<Result<FileContent, DomainError>>;

export interface ContentResponseOptions {
  readonly disposition: "inline" | "attachment";
  /** Security and sharing headers of every answer, errors included. */
  readonly headers: Readonly<Record<string, string>>;
  readonly cacheControl: string;
}

/**
 * Answers a file content request (GET or HEAD) with `Range` support: 416 for a range outside the
 * file, 206 for a satisfiable range, the content type inline only for passive types (brief 12).
 */
export async function sendContent(
  request: FastifyRequest,
  reply: FastifyReply,
  context: HttpContext,
  read: ContentReader,
  options: ContentResponseOptions,
): Promise<FastifyReply> {
  reply.headers(options.headers);
  const rangeHeader = request.headers.range;
  let unsatisfiableSize: number | undefined;
  const content = await read((size) => {
    const range = parseRange(rangeHeader, size);
    if (range === "unsatisfiable") {
      unsatisfiableSize = size;
      return err(domainError("VALIDATION_ERROR", "Range not satisfiable"));
    }
    return ok(range);
  });
  if (unsatisfiableSize !== undefined) {
    return reply
      .code(416)
      .headers({ "accept-ranges": "bytes", "content-range": `bytes */${unsatisfiableSize}` })
      .send();
  }
  if (!content.ok) return sendError(reply, content.error, context);
  const { entry, range, requestedName } = content.value;
  // GET pulls the first chunk before any header is set: the file is opened and verified then,
  // and a failure (replaced, gone) is still answered as a normal error (M1 recheck).
  let body: Readable | undefined;
  if (request.method !== "HEAD") {
    const started = await startStream(content.value.data);
    if (!started.ok) return sendError(reply, started.error, context);
    body = started.value;
  }
  // The name the user asked for: a link downloads under its own name.
  const name = displayName(requestedName);
  reply.headers({
    "content-type": options.disposition === "inline" ? inlineContentType(name) : "application/octet-stream",
    "content-disposition": contentDisposition(options.disposition, name),
    "accept-ranges": "bytes",
    "last-modified": new Date(entry.mtimeMs).toUTCString(),
    "cache-control": options.cacheControl,
    "content-length": String(range === undefined ? entry.size : range.end - range.start),
  });
  if (range !== undefined) {
    reply.code(206).header("content-range", `bytes ${range.start}-${range.end - 1}/${entry.size}`);
  }
  // A failure after this point (the file shrank) aborts the response; the client sees a short body.
  return body === undefined ? reply.send() : reply.send(body);
}

/** Reads the first chunk of `source`, then streams it and the rest; a failure before that is a value. */
export async function startStream(source: AsyncIterable<Uint8Array>): Promise<Result<Readable, DomainError>> {
  const iterator = source[Symbol.asyncIterator]();
  let first: IteratorResult<Uint8Array>;
  try {
    first = await iterator.next();
  } catch (error) {
    if (error instanceof ByteSourceError) return err(error.error);
    throw error;
  }
  async function* all(): AsyncGenerator<Uint8Array> {
    if (first.done === true) return;
    yield first.value;
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) return;
      yield next.value;
    }
  }
  const stream = Readable.from(all(), { objectMode: false });
  // A response destroyed early must release the provider's file handle.
  stream.once("close", () => {
    // Closing can fail (the handle is already gone); that must never become an unhandled rejection.
    iterator.return?.().catch(() => undefined);
  });
  return ok(stream);
}
