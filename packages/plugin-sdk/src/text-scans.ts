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

/** What to look for: plain text of one line, at most 1,000 characters ({@link TEXT_QUERY_MAX_LENGTH}). */
export interface TextSearch {
  readonly query: string;
  /** Case is ignored unless this is `true`. */
  readonly matchCase?: boolean | undefined;
  /** The byte from which on a match may begin; the beginning of the file when left out. */
  readonly from?: number | undefined;
  /** The byte before which a match has to begin; the end of the file when left out. */
  readonly to?: number | undefined;
}

export interface TextMatchesSearch extends TextSearch {
  /** How many matches at most, up to 10,000 ({@link TEXT_MATCHES_MAX}). */
  readonly limit: number;
  /** The last ones in `from` to `to` instead of the first, the very last first. */
  readonly back?: boolean | undefined;
}

/** A match in bytes of the file. */
export interface TextMatch {
  readonly byte: number;
  readonly bytes: number;
}

/** A part of the file, and how many matches begin in it. */
export interface TextMatchCount extends TextMatch {
  readonly matches: number;
}

export interface TextMatches {
  readonly matches: readonly TextMatch[];
  /** The size of the file fdash looked at. */
  readonly size: number;
}

export interface TextMatchCounts {
  /** The parts that have any, in order. */
  readonly parts: readonly TextMatchCount[];
  readonly matches: number;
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
  /** Where a text is found. Matches do not overlap. */
  matches(search: TextMatchesSearch, options: TextScanOptions): Promise<TextMatches>;
  /** How often a text is found, in all and in each part of the file. */
  countMatches(search: TextSearch, options: TextScanOptions): Promise<TextMatchCounts>;
}
