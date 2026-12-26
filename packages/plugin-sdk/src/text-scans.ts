import type { TextEncodingDto } from "@fdash-app/contracts";

/** How the bytes of a file are read. The page names it: fdash does not guess. */
export type TextEncoding = TextEncodingDto;

/** How far a scan is: it waits for others to end, or has read `read` of the `of` bytes it has to. */
export type TextScanProgress = "waiting" | { readonly read: number; readonly of: number };

export interface TextScanOptions {
  readonly encoding: TextEncoding;
  /** An `AbortSignal`: ends the scan, in fdash too, and the call rejects as `fetch` does. */
  readonly signal?: object | undefined;
  /** Called at most about four times a second. */
  readonly onProgress?: ((progress: TextScanProgress) => void) | undefined;
}

/** A place in a file: a byte of it, or the number of a line, of which the first is 1. */
export type TextAt = { readonly byte: number } | { readonly line: number };

export interface TextLine {
  /** Its number; the first line is 1. A line ends with a line feed. */
  readonly line: number;
  /** Where it starts. */
  readonly byte: number;
  /** How many lines the file has, once fdash has counted all of it. */
  readonly lines?: number | undefined;
  /** The size of the file fdash looked at. */
  readonly size: number;
}

/** What fdash finds in a text file for the page ({@link FramePage.text}). */
export interface PageText {
  /**
   * The line that holds a byte, or the start of the line of a number; past the end the last line. The first
   * question about a file takes as long as reading it up to that place, the next ones some milliseconds.
   */
  lines(at: TextAt, options: TextScanOptions): Promise<TextLine>;
}
