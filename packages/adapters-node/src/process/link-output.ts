import type { Writable } from "node:stream";
import {
  LINK_CLOSE,
  LINK_CREDIT,
  LINK_MESSAGE,
  LinkFrameEncoder,
  MAX_LINK_DATA_BYTES,
} from "@fdash-app/contracts";

/** Up to this length a payload is copied behind its header: two writes would cost the reader two reads. */
const JOINED_BYTES = 64 * 1024;

interface WaitingFrame {
  readonly kind: number;
  readonly stream: number;
  readonly payload: Uint8Array | undefined;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

/**
 * The outgoing pipe of a link (`link-frames.ts` in the contracts). Messages and credit go to the pipe at
 * once. Frames of streams wait here until less than one of them is under way, so a message never waits
 * behind more than that.
 */
export class LinkOutput {
  readonly #pipe: Writable;
  readonly #encoder = new LinkFrameEncoder();
  readonly #waiting: WaitingFrame[] = [];
  #state: "open" | "closing" | "closed" = "open";

  constructor(pipe: Writable) {
    this.#pipe = pipe;
  }

  /** Throws a `RangeError` for a message that is too long. */
  message(message: unknown): boolean {
    if (this.#state !== "open") return false;
    const text = JSON.stringify(message);
    this.#write(LINK_MESSAGE, 0, Buffer.from(text));
    return true;
  }

  credit(stream: number, bytes: number): void {
    if (this.#state === "open") this.#pipe.write(this.#encoder.header(LINK_CREDIT, stream, bytes));
  }

  /** Resolves when the next frame of the stream may come; rejects when the link is gone. */
  frame(kind: number, stream: number, payload?: Uint8Array): Promise<void> {
    if (this.#state !== "open") return Promise.reject(disconnected());
    return new Promise((resolve, reject) => {
      this.#waiting.push({ kind, stream, payload, resolve, reject });
      this.#next();
    });
  }

  /** Ends the pipe behind everything that was given before. */
  close(): void {
    if (this.#state !== "open") return;
    this.#state = "closing";
    this.#next();
  }

  /** The pipe takes nothing more. */
  fail(): void {
    this.#state = "closed";
    for (const frame of this.#waiting.splice(0)) frame.reject(disconnected());
    this.#pipe.end();
  }

  #next(): void {
    while (this.#pipe.writableLength < MAX_LINK_DATA_BYTES) {
      const frame = this.#waiting.shift();
      if (frame === undefined) {
        if (this.#state === "closing") {
          this.#state = "closed";
          this.#pipe.end(this.#encoder.header(LINK_CLOSE, 0, 0));
        }
        return;
      }
      this.#write(frame.kind, frame.stream, frame.payload, () => this.#next());
      frame.resolve();
    }
  }

  #write(kind: number, stream: number, payload: Uint8Array = new Uint8Array(), written?: () => void): void {
    const header = this.#encoder.header(kind, stream, payload.length);
    if (payload.length <= JOINED_BYTES) {
      this.#pipe.write(Buffer.concat([header, payload]), written);
      return;
    }
    // One vectored write where the system has one.
    this.#pipe.cork();
    this.#pipe.write(header);
    this.#pipe.write(payload, written);
    this.#pipe.uncork();
  }
}

export function disconnected(): Error {
  return new Error("Transport disconnected");
}
