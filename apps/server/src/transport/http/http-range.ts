/** A single byte range requested with `Range: bytes=...`: inclusive start, exclusive end. */
export interface RequestedRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Parses a `Range` header against a file size (RFC 9110, 14.1). Returns:
 * - `undefined`: no usable range, serve the whole file (absent header, other units, several ranges,
 *   which a server may ignore);
 * - `"unsatisfiable"`: answer 416;
 * - the range otherwise (`bytes=a-b`, `bytes=a-`, `bytes=-n`).
 */
export function parseRange(
  header: string | undefined,
  size: number,
): RequestedRange | "unsatisfiable" | undefined {
  if (header === undefined) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return undefined;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return undefined;
  if (first === "") {
    const suffix = Number(last);
    if (suffix === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size };
  }
  const start = Number(first);
  if (start >= size) return "unsatisfiable";
  const end = last === "" ? size : Math.min(size, Number(last) + 1);
  if (end <= start) return undefined;
  return { start, end };
}
