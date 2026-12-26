/** The text of a file from any place on: which bytes are read for it, how they are decoded and where its lines begin. */

import type { FileBytes } from "./file-bytes.ts";
import { looksBinary } from "./shown-text.ts";
import {
  byteOrderMark,
  characterStart,
  encodingOfPart,
  encodingOfWhole,
  type TextEncoding,
} from "./text-encoding.ts";
import {
  breakAfter,
  breakBefore,
  countBreaks,
  type Edge,
  linesFrom,
  PIECE_BYTES,
  type ShownLine,
} from "./text-lines.ts";

/** Some lines that are shown and let go together. */
export interface Block {
  readonly from: number;
  readonly to: number;
  readonly lines: readonly ShownLine[];
  /** Its last line has no end yet: the file ended there when it was read. */
  readonly isOpen: boolean;
  /** From `from` to `to`, to find places in the lines. */
  readonly bytes: Uint8Array;
}

export interface TextFileOptions {
  readonly blockBytes?: number;
  readonly blockLines?: number;
}

/** The most a block has. */
export const BLOCK_BYTES = 64 * 1024;
const BLOCK_LINES = 1000;
/** A file up to this size is read whole before its encoding is told. */
const SMALL_BYTES = 2 * 1024 * 1024;
/** One with more lines takes too long to lay out whole, whatever its size. */
const SMALL_LINES = 20_000;
/** How much of its start tells whether a file is binary. */
const START_BYTES = 8192;

export class TextFile {
  readonly #bytes: FileBytes;
  readonly #blockBytes: number;
  readonly #blockLines: number;
  #encoding: TextEncoding = "utf-8";
  /** Whether bytes over 127 or a mark have told the encoding. */
  #isDecided = false;
  #isBinary = false;
  #isSmall = false;
  /** Behind the byte order mark. */
  #start = 0;

  constructor(bytes: FileBytes, options: TextFileOptions = {}) {
    this.#bytes = bytes;
    this.#blockBytes = options.blockBytes ?? BLOCK_BYTES;
    this.#blockLines = options.blockLines ?? BLOCK_LINES;
  }

  get encoding(): TextEncoding {
    return this.#encoding;
  }

  get isBinary(): boolean {
    return this.#isBinary;
  }

  /** Where the text begins and ends in the file. */
  get start(): number {
    return this.#start;
  }

  get end(): number {
    return this.#bytes.size;
  }

  /** Whether it is small enough to be shown whole; one that grows ends to be. */
  get isSmall(): boolean {
    return this.#isSmall && this.end <= SMALL_BYTES;
  }

  /** Reads what is needed to show the file around the byte `at`: its size, and how it is decoded. */
  async open(at: number, signal?: AbortSignal): Promise<void> {
    const isDeep = at > START_BYTES;
    // Both at once, so that a place deep in the file takes no longer than its beginning.
    const near = Math.max(0, at - this.#blockBytes);
    const [start, around] = await Promise.all([
      isDeep ? this.#bytes.look(0, START_BYTES, signal) : this.#bytes.read(0, START_BYTES, signal),
      isDeep ? this.#bytes.read(near, near + 2 * this.#blockBytes, signal) : undefined,
    ]);
    const mark = byteOrderMark(start);
    this.#isBinary = (mark === undefined || mark.encoding === "utf-8") && looksBinary(start);
    this.#start = mark?.bytes ?? 0;
    this.#isDecided = mark !== undefined || this.#isBinary;
    this.#encoding = mark?.encoding ?? (this.#isBinary ? "windows-1252" : "utf-8");
    this.#isSmall = false;
    if (this.end <= SMALL_BYTES) {
      const whole = await this.#bytes.read(0, this.end, signal);
      if (!this.#isDecided) this.#encoding = encodingOfWhole(whole);
      this.#isDecided = true;
      this.#isSmall = countBreaks(whole, this.#encoding) <= SMALL_LINES;
    } else {
      this.#decide(around ?? (await this.#bytes.read(0, 2 * this.#blockBytes, signal)));
      this.#decide(start);
    }
  }

  /** The line at the byte `at`, or in a very long line the piece of it. */
  async edgeAt(at: number, signal?: AbortSignal): Promise<Edge> {
    // fdash found something behind the end that is known: the file grew.
    if (at > this.end) await this.#bytes.refresh(signal);
    const place = Math.max(this.#start, Math.min(at, this.end));
    const nearest = this.#aligned(Math.max(this.#start, place - this.#blockBytes));
    // A little more on both sides, to see where characters begin.
    const from = Math.max(this.#start, nearest - 4);
    const bytes = await this.#bytes.read(from, place + 4, signal);
    const found = breakBefore(bytes, this.#aligned(place) - from, this.#encoding);
    if (found === -1 && from > this.#start) {
      const piece = Math.max(nearest, place - (place % PIECE_BYTES));
      return { at: from + characterStart(bytes, piece - from, this.#encoding), startsLine: false };
    }
    const line = found === -1 ? 0 : found;
    const pieces = Math.floor((place - from - line) / PIECE_BYTES);
    const start = characterStart(bytes, line + pieces * PIECE_BYTES, this.#encoding);
    return { at: from + (pieces === 0 ? line : start), startsLine: pieces === 0 };
  }

  /** The lines from `edge` on, or `undefined` at the end of the file. */
  async blockAfter(edge: Edge, signal?: AbortSignal): Promise<Block | undefined> {
    if (edge.at >= this.end) return undefined;
    // A little more than a block, to see where its last character ends.
    const bytes = await this.#bytes.read(edge.at, edge.at + this.#blockBytes + 4, signal);
    this.#decide(bytes);
    let used = bytes;
    if (bytes.length > this.#blockBytes) {
      used = bytes.subarray(0, characterStart(bytes, this.#blockBytes, this.#encoding));
      const last = breakBefore(used, used.length, this.#encoding);
      // A line that goes on behind the block is cut there; its pieces go on in the next one.
      if (last !== -1) used = used.subarray(0, last);
    }
    return this.#block(
      linesFrom({ from: edge.at, bytes: used }, edge, this.#encoding, this.#blockLines),
      used,
      edge.at,
    );
  }

  /** The lines before the byte `to`, where a line or a piece begins, or `undefined` at the beginning of the text. */
  async blockBefore(to: number, signal?: AbortSignal): Promise<Block | undefined> {
    if (to <= this.#start) return undefined;
    const from = this.#aligned(Math.max(this.#start, to - this.#blockBytes));
    // A little more than a block, to see whether a line or a character begins there.
    const readFrom = Math.max(this.#start, from - 4);
    const bytes = await this.#bytes.read(readFrom, to, signal);
    this.#decide(bytes);
    const before = from - readFrom;
    let first = 0;
    let startsLine = true;
    if (before > 0 && breakBefore(bytes, before, this.#encoding) !== before) {
      const next = breakAfter(bytes, before, this.#encoding);
      startsLine = next !== -1 && next < bytes.length;
      first = startsLine ? next : characterStart(bytes, before, this.#encoding);
    } else first = before;
    const edge = { at: readFrom + first, startsLine };
    const lines = linesFrom({ from: readFrom, bytes }, edge, this.#encoding, Number.POSITIVE_INFINITY);
    return this.#block(lines.slice(-this.#blockLines), bytes, readFrom);
  }

  #block(lines: readonly ShownLine[], bytes: Uint8Array, from: number): Block | undefined {
    const [first, last] = [lines[0], lines.at(-1)];
    if (first === undefined || last === undefined) return undefined;
    // A copy, so that the part of the file it comes from can be let go.
    const isOpen = last.to >= this.end && !last.text.endsWith("\n");
    return {
      from: first.from,
      to: last.to,
      lines,
      isOpen,
      bytes: bytes.slice(first.from - from, last.to - from),
    };
  }

  /** UTF-16 has its characters at even places. */
  #aligned(at: number): number {
    return this.#encoding.startsWith("utf-16") ? at - (at % 2) : at;
  }

  /** Learns the encoding from the first bytes that tell it. */
  #decide(bytes: Uint8Array): void {
    if (this.#isDecided) return;
    const encoding = encodingOfPart(bytes);
    if (encoding === undefined) return;
    this.#encoding = encoding;
    this.#isDecided = true;
  }
}
