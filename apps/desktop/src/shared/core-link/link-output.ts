import type { Writable } from "node:stream";
import { LINK_CLOSE, LINK_CREDIT, LINK_MESSAGE, LinkFrameEncoder } from "@fdash-app/contracts";

/** Bytes under way in the pipe from which frames of streams wait, so that a message overtakes them. */
const BUSY_BYTES = 256 * 1024;

interface WaitingFrame {
  readonly kind: number;
  readonly stream: number;
  readonly payload: Uint8Array;
}

const NO_BYTES = new Uint8Array();

/**
 * The outgoing pipe of the link, in the frames of `link-frames.ts` (contracts): messages and credit go out at
 * once, frames of streams when little is under way. The credit of the streams limits how many wait.
 */
export class LinkOutput {
  readonly #pipe: Writable;
  readonly #encoder = new LinkFrameEncoder();
  readonly #waiting: WaitingFrame[] = [];

  constructor(pipe: Writable) {
    this.#pipe = pipe;
  }

  /** Throws a `RangeError` for a message that is too long. */
  message(message: unknown): void {
    this.#write(LINK_MESSAGE, 0, new TextEncoder().encode(JSON.stringify(message)));
  }

  credit(stream: number, bytes: number): void {
    this.#pipe.write(this.#encoder.header(LINK_CREDIT, stream, bytes));
  }

  frame(kind: number, stream: number, payload: Uint8Array = NO_BYTES): void {
    this.#waiting.push({ kind, stream, payload });
    this.#next();
  }

  /** Says that nothing more comes and ends the pipe. What waits is dropped: its streams fail. */
  close(): void {
    this.#waiting.length = 0;
    this.#pipe.end(this.#encoder.header(LINK_CLOSE, 0, 0));
  }

  #next(): void {
    while (this.#pipe.writableLength < BUSY_BYTES) {
      const frame = this.#waiting.shift();
      if (frame === undefined) return;
      this.#write(frame.kind, frame.stream, frame.payload, () => this.#next());
    }
  }

  #write(kind: number, stream: number, payload: Uint8Array, written?: () => void): void {
    // One vectored write: written apart, the header costs a system call of its own.
    this.#pipe.cork();
    this.#pipe.write(
      this.#encoder.header(kind, stream, payload.length),
      payload.length === 0 ? written : undefined,
    );
    if (payload.length > 0) this.#pipe.write(payload, written);
    this.#pipe.uncork();
  }
}
