/** Longer lines are cut here, so output without line ends never fills the memory. The log cuts much earlier. */
export const MAX_LINE_CHARACTERS = 64 * 1024;

/**
 * Splits a text stream's chunks into lines (`\n` or `\r\n`, as a Windows process may write); a
 * chunk may end in the middle of a line, which waits for the next chunk or `end`. Of a line longer than
 * {@link MAX_LINE_CHARACTERS} only that beginning is handed on, as soon as it is there.
 */
export class LineSplitter {
  readonly #onLine: (line: string) => void;
  #pending = "";
  /** The beginning of the line was handed on; the rest is dropped up to its end. */
  #dropping = false;

  constructor(onLine: (line: string) => void) {
    this.#onLine = onLine;
  }

  push(chunk: string): void {
    const parts = chunk.split("\n");
    const last = parts.pop() ?? "";
    for (const part of parts) {
      this.#add(part);
      this.end();
    }
    this.#add(last);
  }

  /** The line ended, or the stream did: a last line without a newline is still a line. */
  end(): void {
    const line = this.#pending;
    this.#pending = "";
    if (!this.#dropping) this.#emit(line);
    this.#dropping = false;
  }

  #add(part: string): void {
    if (this.#dropping) return;
    this.#pending += part;
    if (this.#pending.length < MAX_LINE_CHARACTERS) return;
    this.#emit(this.#pending.slice(0, MAX_LINE_CHARACTERS));
    this.#pending = "";
    this.#dropping = true;
  }

  #emit(part: string): void {
    const line = part.endsWith("\r") ? part.slice(0, -1) : part;
    if (line.trim() !== "") this.#onLine(line);
  }
}
