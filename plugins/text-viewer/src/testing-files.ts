/** Files for tests: bytes that are computed when they are read, so one of many GiB takes no memory. */

import type { RangeAnswer, ReadRange } from "./file-bytes.ts";

/** Each line of a computed file has this many bytes and says its number: `Line 000000001 of it\n`. */
export const LINE_BYTES = 21;

export const numberedLine = (number: number) => `Line ${String(number).padStart(9, "0")} of it\n`;

/** Any file, as the page reads it; `asked` has the ranges it was asked for. */
export class TestFile {
  readonly asked: { readonly from: number; readonly to: number }[] = [];
  size: number;
  version = "1";
  #bytesAt: (from: number, to: number) => Uint8Array;

  constructor(size: number, bytesAt: (from: number, to: number) => Uint8Array) {
    this.size = size;
    this.#bytesAt = bytesAt;
  }

  static of(content: string | Uint8Array): TestFile {
    const file = new TestFile(0, () => new Uint8Array());
    file.write(content);
    return file;
  }

  /** `lines` numbered lines. */
  static numbered(lines: number): TestFile {
    return new TestFile(lines * LINE_BYTES, (from, to) => {
      const first = Math.floor(from / LINE_BYTES);
      let text = "";
      for (let line = first; line * LINE_BYTES < to; line += 1) text += numberedLine(line + 1);
      return new TextEncoder().encode(text).slice(from - first * LINE_BYTES, to - first * LINE_BYTES);
    });
  }

  /** The file has this content now. */
  write(content: string | Uint8Array): void {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    this.size = bytes.length;
    this.version = `${this.version}+`;
    this.#bytesAt = (from, to) => bytes.slice(from, to);
  }

  readonly read: ReadRange = (from, to, signal): Promise<RangeAnswer> => {
    signal?.throwIfAborted();
    this.asked.push({ from, to });
    const [size, version] = [this.size, this.version];
    const bytes = this.#bytesAt(Math.min(from, size), Math.min(to, size));
    return new Promise((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason as Error));
      queueMicrotask(() => resolve({ bytes, size, version }));
    });
  };
}

/** Text as UTF-16, with its mark. */
export function utf16(text: string, order: "le" | "be"): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, order === "le");
  for (let at = 0; at < text.length; at += 1) view.setUint16(2 + at * 2, text.charCodeAt(at), order === "le");
  return bytes;
}
