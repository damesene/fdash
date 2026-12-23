import { close, read } from "node:fs";
import { Readable } from "node:stream";
import { FRAME_HEADER_BYTES, MAX_FRAME_PAYLOAD } from "@fdash-app/contracts";

const WINDOWS = process.platform === "win32";
/**
 * Most bytes one read asks for. The "pipes" of `child_process` are Unix socket pairs on Linux,
 * whose buffers hold about 200 KiB, so a read returns up to that much when the writer is ahead. On
 * Windows they are named pipes, where a read can return a whole write: asking for one full frame
 * with its header takes a quarter of the reads (parent to child 1.2 instead of 2 times a bare pipe).
 */
const READ_BYTES = WINDOWS ? MAX_FRAME_PAYLOAD + FRAME_HEADER_BYTES : 256 * 1024;
/** Bytes of one slab that successive reads fill. */
const SLAB_BYTES = WINDOWS ? 4 * READ_BYTES : 2 << 20;
const EMPTY = Buffer.alloc(0);

/**
 * The bytes of a pipe's read end, given as a file descriptor (a child's binary pipe, ADR-0014),
 * as a stream. Like `fs.createReadStream` it reads in Node's thread pool, which works under the
 * permission model without network access (a socket on the descriptor needs `--allow-net`), with
 * two differences that matter for throughput (docs/progress/m6-performance.md):
 *
 * - The next read is issued before a chunk is handed on, so the thread pool reads while the
 *   chunk is parsed and consumed (a file stream reads only when asked).
 * - Reads go into the free part of a shared slab and come out as views of it: one allocation per
 *   several reads instead of one buffer of the full read size per read plus a copy of a short
 *   read. In a process with a large heap (zod schemas) the garbage collections that churn
 *   triggers cost about as much as the bytes themselves.
 *
 * Views never overlap, so a chunk handed on is never written again; a chunk kept by a consumer
 * keeps its slab alive. Destroying the stream closes the descriptor once a pending read returned.
 */
export class PipeReadStream extends Readable {
  readonly #fd: number;
  #slab: Buffer = EMPTY;
  #offset = 0;
  #reading = false;
  /** The stream asked for more and has not refused a chunk since ({@link Readable.push}). */
  #wanted = false;
  #closeAfterRead: (() => void) | undefined;

  constructor(fd: number) {
    super({ highWaterMark: READ_BYTES });
    this.#fd = fd;
  }

  override _read(): void {
    this.#wanted = true;
    if (!this.#reading) this.#startRead();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    const finish = (): void => close(this.#fd, (closeError) => callback(error ?? closeError));
    if (this.#reading) this.#closeAfterRead = finish;
    else finish();
  }

  #startRead(): void {
    if (this.#slab.length - this.#offset < READ_BYTES) {
      this.#slab = Buffer.allocUnsafeSlow(SLAB_BYTES);
      this.#offset = 0;
    }
    const slab = this.#slab;
    const offset = this.#offset;
    this.#reading = true;
    read(this.#fd, slab, offset, READ_BYTES, null, (error, bytesRead) => {
      this.#reading = false;
      if (this.destroyed) {
        this.#closeAfterRead?.();
        return;
      }
      if (error !== null) {
        this.destroy(error);
        return;
      }
      if (bytesRead === 0) {
        this.push(null);
        return;
      }
      this.#offset = offset + bytesRead;
      // The next read runs in the thread pool while this chunk is handed on and handled.
      if (this.#wanted) this.#startRead();
      if (!this.push(slab.subarray(offset, offset + bytesRead))) this.#wanted = false;
    });
  }
}
