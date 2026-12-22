/** Lines, words and bytes of a text. */
export interface Counts {
  readonly lines: number;
  readonly words: number;
  readonly bytes: number;
}

const NEWLINE = 0x0a;

/** ASCII white space (space, tab, line feed, vertical tab, form feed, carriage return). */
const isSpace = (byte: number) => byte === 0x20 || (byte >= 0x09 && byte <= 0x0d);

/**
 * Counts a text as its bytes arrive, in chunks of any size: a word is a run of bytes that are not
 * ASCII white space (as `wc -w` counts), a line ends with a line feed or the end of the text.
 * Works on bytes, so any ASCII-compatible encoding (UTF-8, Latin-1) counts alike.
 */
export class WordCounter {
  #lines = 0;
  #words = 0;
  #bytes = 0;
  #inWord = false;
  #last = NEWLINE;

  add(chunk: Uint8Array): void {
    for (const byte of chunk) {
      if (byte === NEWLINE) this.#lines += 1;
      const space = isSpace(byte);
      if (!space && !this.#inWord) this.#words += 1;
      this.#inWord = !space;
    }
    this.#bytes += chunk.length;
    if (chunk.length > 0) this.#last = chunk[chunk.length - 1] ?? NEWLINE;
  }

  counts(): Counts {
    return { lines: this.#lines + (this.#last === NEWLINE ? 0 : 1), words: this.#words, bytes: this.#bytes };
  }
}
