import {
  BYTE_FRAME_MAX_BYTES,
  encodeFrameHeader,
  FRAME_ABORT,
  FRAME_END,
  LINK_STREAM_WINDOW_BYTES,
} from "@fdash-app/contracts";

/** A byte stream this side sends. After `write` answered `false` nothing more needs to be sent. */
export interface OutgoingLinkStream {
  readonly id: number;
  /** Waits for the receiver's credit; `false` when it reads no more or the link is gone. One at a time. */
  write(chunk: Uint8Array): Promise<boolean>;
  end(): void;
  /** Fails the stream at the receiver. */
  abort(): void;
}

/**
 * The sending side of a stream with credit (`desktop-link.ts`): never more than
 * {@link LINK_STREAM_WINDOW_BYTES} that the receiver has not read, so the pipe's queue stays bounded too.
 */
export class CreditedOutgoingStream implements OutgoingLinkStream {
  readonly id: number;
  readonly #frame: (header: Uint8Array, payload?: Uint8Array) => void;
  readonly #onEnded: () => void;
  #credit = LINK_STREAM_WINDOW_BYTES;
  #wanted = true;
  #ended = false;
  #wake: (() => void) | undefined;

  /** `frame` puts a frame into the pipe, `onEnded` hears that the stream sends no more. */
  constructor(id: number, frame: (header: Uint8Array, payload?: Uint8Array) => void, onEnded: () => void) {
    this.id = id;
    this.#frame = frame;
    this.#onEnded = onEnded;
  }

  async write(chunk: Uint8Array): Promise<boolean> {
    for (let offset = 0; offset < chunk.length; offset += BYTE_FRAME_MAX_BYTES) {
      const part = chunk.subarray(offset, offset + BYTE_FRAME_MAX_BYTES);
      while (this.#wanted && !this.#ended && this.#credit < part.length) {
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
        });
      }
      if (!this.#wanted || this.#ended) return false;
      this.#credit -= part.length;
      this.#frame(encodeFrameHeader(this.id, part.length), part);
    }
    return this.#wanted && !this.#ended;
  }

  end(): void {
    this.#finish(FRAME_END);
  }

  abort(): void {
    this.#finish(FRAME_ABORT);
  }

  /** The receiver has read `bytes` more. */
  granted(bytes: number): void {
    this.#credit += bytes;
    this.#signal();
  }

  /** The receiver reads no more, or the link is gone. */
  unwanted(): void {
    this.#wanted = false;
    this.#signal();
  }

  #finish(length: number): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#frame(encodeFrameHeader(this.id, length));
    this.#signal();
    this.#onEnded();
  }

  #signal(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
  }
}
