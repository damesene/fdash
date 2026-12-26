/** Ranges of a file over HTTP, through its content URL. */

import { contentRangeTotal, type FileAccess } from "@fdash-app/plugin-sdk/web";
import type { ReadRange } from "./file-bytes.ts";

/**
 * How long one part may take to arrive: a read that outlives the server (a restart, a dropped connection) fails and offers
 * Retry rather than "Reading…" forever (m6-plan item 16).
 */
const PART_TIMEOUT_MS = 30_000;

/** A read nobody waits for any more. An answer, as a failure would make `access` give up its URL. */
const GIVEN_UP = { status: 0 } as const;

export function httpRanges(access: FileAccess): ReadRange {
  return async (from, to, signal) => {
    const response = await access.fetch(async (url) => {
      const timeout = AbortSignal.timeout(PART_TIMEOUT_MS);
      try {
        return await fetch(url, {
          headers: { Range: `bytes=${String(from)}-${String(to - 1)}` },
          cache: "no-store",
          credentials: "omit",
          signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
        });
      } catch (error) {
        if (signal?.aborted === true) return GIVEN_UP;
        throw error;
      }
    });
    signal?.throwIfAborted();
    if (!(response instanceof Response)) throw new Error("The read was given up");
    const version = response.headers.get("last-modified") ?? undefined;
    const total = contentRangeTotal(response.headers.get("content-range"));
    if (response.status === 416) return { bytes: new Uint8Array(), size: total ?? 0, version };
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // A server without ranges sends the whole file at once.
    if (response.status === 200) return { bytes: bytes.subarray(from, to), size: bytes.length, version };
    return { bytes, size: total ?? from + bytes.length, version };
  };
}
