import type { ApiError } from "@fdash-app/contracts";
import type { ContentReader } from "@fdash-app/core-api";
import { type DomainError, displayName, domainError, err, ok, type Result } from "@fdash-app/domain";
import { contentDisposition, inlineContentType } from "../http/content-headers.ts";
import { parseRange } from "../http/http-range.ts";
import { type StartedSource, startSource } from "./started-source.ts";

export interface ContentRequest {
  /** The request's `Range` header, if any. */
  readonly range: string | undefined;
  /** A HEAD request: headers only, the file is not read. */
  readonly head: boolean;
  readonly disposition: "inline" | "attachment";
  readonly cacheControl: string;
}

/** How a transport answers a file content request. */
export type ContentAnswer =
  | { readonly kind: "unsatisfiable"; readonly headers: Readonly<Record<string, string>> }
  | { readonly kind: "failed"; readonly error: ContentFailure }
  | {
      readonly kind: "content";
      readonly status: 200 | 206;
      readonly headers: Readonly<Record<string, string>>;
      /** The bytes; absent for HEAD. */
      readonly body: StartedSource | undefined;
    };

/** A failure from the core API (already an error body) or of the stream itself. */
type ContentFailure =
  | { readonly from: "api"; readonly body: ApiError }
  | { readonly from: "stream"; readonly error: DomainError };

/**
 * File content (GET or HEAD) with `Range` support, independent of the transport (HTTP in Fastify,
 * the desktop app's `fdash:` scheme): 416 for a range outside the file, 206 for a satisfiable range,
 * the content type inline only for passive types (brief 12).
 */
export async function answerContent(read: ContentReader, request: ContentRequest): Promise<ContentAnswer> {
  let unsatisfiableSize: number | undefined;
  const content = await read((size) => {
    const range = parseRange(request.range, size);
    if (range === "unsatisfiable") {
      unsatisfiableSize = size;
      return err(domainError("VALIDATION_ERROR", "Range not satisfiable"));
    }
    return ok(range);
  });
  if (unsatisfiableSize !== undefined) {
    return {
      kind: "unsatisfiable",
      headers: { "accept-ranges": "bytes", "content-range": `bytes */${unsatisfiableSize}` },
    };
  }
  if (!content.ok) return { kind: "failed", error: { from: "api", body: content.error } };
  const { entry, range, requestedName } = content.value;
  let body: StartedSource | undefined;
  if (!request.head) {
    const started: Result<StartedSource, DomainError> = await startSource(content.value.data);
    if (!started.ok) return { kind: "failed", error: { from: "stream", error: started.error } };
    body = started.value;
  }
  // The name the user asked for: a link downloads under its own name.
  const name = displayName(requestedName);
  const headers: Record<string, string> = {
    "content-type": request.disposition === "inline" ? inlineContentType(name) : "application/octet-stream",
    "content-disposition": contentDisposition(request.disposition, name),
    "accept-ranges": "bytes",
    "last-modified": new Date(entry.mtimeMs).toUTCString(),
    "cache-control": request.cacheControl,
    "content-length": String(range === undefined ? entry.size : range.end - range.start),
  };
  if (range === undefined) return { kind: "content", status: 200, headers, body };
  headers["content-range"] = `bytes ${range.start}-${range.end - 1}/${entry.size}`;
  return { kind: "content", status: 206, headers, body };
}
