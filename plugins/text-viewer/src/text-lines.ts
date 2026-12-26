/** Cuts bytes of a file into the lines that are shown. Pure: bytes in, lines out. */

import { showControls } from "./shown-text.ts";
import { characterStart, decode, lineFeed, type TextEncoding } from "./text-encoding.ts";

/** A line of the file as it is shown, or a piece of a very long one. */
export interface ShownLine {
  /** Where it begins in the file. */
  readonly from: number;
  /** Behind its line break. */
  readonly to: number;
  /** Whether it begins a line of the file; a further piece of a long line does not. */
  readonly startsLine: boolean;
  /** With the line break, as a line feed; the bytes of `\r\n` are one. */
  readonly text: string;
}

/**
 * The most bytes of a line shown as one; a longer one is cut into pieces, whatever the options are. Without word wrap the browser
 * lays out and draws all of a row, however little of it is seen, which takes long for scripts with many characters.
 */
export const PIECE_BYTES = 2 * 1024;

/** A place where a line of the file begins or, inside of a long one, a piece of it. */
export interface Edge {
  readonly at: number;
  readonly startsLine: boolean;
}

/** Bytes of the file and where they stand. For UTF-16 they begin at an even place. */
export interface Slice {
  readonly from: number;
  readonly bytes: Uint8Array;
}

/** Where the first line break at or behind `start`, a place in `bytes`, ends; -1 when there is none. */
export function breakAfter(bytes: Uint8Array, start: number, encoding: TextEncoding): number {
  const [first = 0, second] = lineFeed(encoding);
  if (second === undefined) return bytes.indexOf(first, start) + 1 || -1;
  for (let at = bytes.indexOf(first, start); at !== -1; at = bytes.indexOf(first, at + 1))
    if (at % 2 === 0 && bytes[at + 1] === second) return at + 2;
  return -1;
}

/** Where the last line break that ends at or before `end`, a place in `bytes`, ends; -1 when there is none. */
export function breakBefore(bytes: Uint8Array, end: number, encoding: TextEncoding): number {
  const [first = 0, second] = lineFeed(encoding);
  if (second === undefined) return end <= 0 ? -1 : bytes.lastIndexOf(first, end - 1) + 1 || -1;
  if (end < 2) return -1;
  for (
    let at = bytes.lastIndexOf(first, end - 2);
    at !== -1;
    at = at === 0 ? -1 : bytes.lastIndexOf(first, at - 1)
  )
    if (at % 2 === 0 && bytes[at + 1] === second) return at + 2;
  return -1;
}

export function countBreaks(bytes: Uint8Array, encoding: TextEncoding): number {
  let count = 0;
  for (let at = breakAfter(bytes, 0, encoding); at !== -1; at = breakAfter(bytes, at, encoding)) count += 1;
  return count;
}

/**
 * The lines from `edge` on, at most `most` of them, to the end of the slice. The last one may be cut off there: it has no line
 * break then, and the caller decides whether that is the end of the file.
 */
export function linesFrom(slice: Slice, edge: Edge, encoding: TextEncoding, most: number): ShownLine[] {
  const { from, bytes } = slice;
  const lines: ShownLine[] = [];
  let at = edge.at - from;
  let startsLine = edge.startsLine;
  while (at < bytes.length && lines.length < most) {
    const found = breakAfter(bytes, at, encoding);
    const lineEnd = found === -1 ? bytes.length : found;
    // Counted from the start of the line or of what is known of it, so a jump into it cuts it in the same places.
    const start = at;
    for (let piece = 1; at < lineEnd && lines.length < most; piece += 1) {
      const nominal = start + piece * PIECE_BYTES;
      const cut = nominal >= lineEnd ? lineEnd : characterStart(bytes, nominal, encoding);
      const end = cut > at ? cut : lineEnd;
      lines.push({
        from: from + at,
        to: from + end,
        startsLine,
        text: textOf(bytes.subarray(at, end), encoding),
      });
      startsLine = false;
      at = end;
    }
    startsLine = found !== -1;
  }
  return lines;
}

function textOf(bytes: Uint8Array, encoding: TextEncoding): string {
  const text = decode(bytes, encoding);
  return showControls(text.endsWith("\r\n") ? `${text.slice(0, -2)}\n` : text);
}
