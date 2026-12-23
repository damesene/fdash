/**
 * Splits a text stream's chunks into lines (`\n` or `\r\n`, as a Windows process may write); a
 * chunk may end in the middle of a line, which waits for the next chunk or `end`.
 */
export class LineSplitter {
  readonly #onLine: (line: string) => void;
  #pending = "";

  constructor(onLine: (line: string) => void) {
    this.#onLine = onLine;
  }

  push(chunk: string): void {
    const parts = (this.#pending + chunk).split("\n");
    this.#pending = parts.pop() ?? "";
    for (const part of parts) this.#emit(part);
  }

  /** The stream ended: a last line without a newline is still a line. */
  end(): void {
    const rest = this.#pending;
    this.#pending = "";
    if (rest !== "") this.#emit(rest);
  }

  #emit(part: string): void {
    const line = part.endsWith("\r") ? part.slice(0, -1) : part;
    if (line.trim() !== "") this.#onLine(line);
  }
}
