import type { Readable } from "node:stream";

/** What is read of a refused body to keep its connection; more closes it (M5-25). */
export const REFUSED_BODY_DRAIN_BYTES = 1024 * 1024;

/** A request's `Content-Length` as a number, when it has a valid one (a chunked body has none). */
export function contentLength(headers: {
  readonly "content-length"?: string | undefined;
}): number | undefined {
  const text = headers["content-length"];
  if (text === undefined || !/^\d+$/.test(text)) return undefined;
  const length = Number(text);
  return Number.isSafeInteger(length) ? length : undefined;
}

/**
 * Reads and drops what is left of a request body a route did not consume (a refused upload), so
 * the connection can serve the next request; when more than `limitBytes` keeps arriving, the
 * request is destroyed instead, which closes the connection (M5-25). A client cannot make the
 * server read an unbounded body it already refused.
 */
export function drainAtMost(body: Readable, limitBytes: number): void {
  if (body.readableEnded || body.destroyed) return;
  let seen = 0;
  body.on("data", (chunk: { readonly length: number }) => {
    seen += chunk.length;
    if (seen > limitBytes) body.destroy();
  });
  // A destroyed request may still report an error; nothing waits for it any more.
  body.on("error", () => undefined);
  body.resume();
}
