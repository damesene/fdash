import { contentRangeTotal, type FileAccess } from "@fdash-app/plugin-sdk/web";

/** Bytes of the first read: pdf.js's own range size, so the first part answers its first ask. */
export const FIRST_PART_BYTES = 65_536;

/**
 * How long one part may take to arrive: a read that outlives the server (a restart, a dropped
 * connection) fails and offers Retry rather than "Reading…" forever (m6-plan item 16).
 */
const PART_TIMEOUT_MS = 30_000;

/** One part of the document: its bytes, the file's size when the server said it, and whether it is all of it. */
export interface Part {
  readonly bytes: Uint8Array;
  readonly total: number | undefined;
  readonly whole: boolean;
}

/** What the page needs of `fetch` (the browser's is one). */
export type FetchBytes = (
  url: string,
  init: {
    readonly headers: Record<string, string>;
    readonly credentials: "omit";
    readonly signal: AbortSignal;
  },
) => Promise<{
  readonly status: number;
  readonly ok: boolean;
  readonly headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

/**
 * Reads the bytes `[begin, end)` of the document through `access`, which renews an expired URL
 * (the SDK's rule, the same on every page). A server without ranges answers the whole file; past
 * the end (an empty file) there is nothing. Rejects on any other failure.
 */
export async function readPart(
  access: FileAccess,
  begin: number,
  end: number,
  fetchBytes: FetchBytes,
): Promise<Part> {
  const response = await access.fetch((url) =>
    fetchBytes(url, {
      headers: { Range: `bytes=${String(begin)}-${String(end - 1)}` },
      credentials: "omit",
      signal: AbortSignal.timeout(PART_TIMEOUT_MS),
    }),
  );
  if (response.status === 416) return { bytes: new Uint8Array(), total: 0, whole: true };
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const whole = response.status === 200;
  return {
    bytes,
    total: whole ? bytes.length : contentRangeTotal(response.headers.get("content-range")),
    whole,
  };
}
