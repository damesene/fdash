import { concatBytes, type ReadAt, readExact } from "./bytes.ts";
import { ZipFormatError } from "./errors.ts";

/**
 * Reads a byte range of the archive front to back in ranged chunks, so a large central directory
 * is parsed without holding all of it in memory.
 */
export class ChunkedCursor {
  readonly #read: ReadAt;
  readonly #end: number;
  readonly #chunkSize: number;
  #buffer: Uint8Array = new Uint8Array(0);
  #bufferStart: number;
  #position: number;

  constructor(read: ReadAt, start: number, end: number, chunkSize: number) {
    this.#read = read;
    this.#end = end;
    this.#chunkSize = chunkSize;
    this.#bufferStart = start;
    this.#position = start;
  }

  get position(): number {
    return this.#position;
  }

  get remaining(): number {
    return this.#end - this.#position;
  }

  /**
   * The next `length` bytes. The view is valid until the next call; copy what must be kept.
   */
  async take(length: number): Promise<Uint8Array> {
    if (length > this.remaining)
      throw new ZipFormatError("The zip archive is corrupt: a central directory record is cut short");
    const bufferEnd = this.#bufferStart + this.#buffer.length;
    if (this.#position + length > bufferEnd) {
      const keep = this.#buffer.subarray(this.#position - this.#bufferStart);
      const want = Math.min(this.#end - bufferEnd, Math.max(length - keep.length, this.#chunkSize));
      const fresh = await readExact(this.#read, bufferEnd, want);
      this.#buffer = keep.length === 0 ? fresh : concatBytes([keep, fresh]);
      this.#bufferStart = this.#position;
    }
    const from = this.#position - this.#bufferStart;
    this.#position += length;
    return this.#buffer.subarray(from, from + length);
  }
}
