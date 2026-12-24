import {
  BYTE_FRAME_MAX_BYTES,
  LINK_ABORT,
  LINK_DATA,
  LINK_END,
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
 * {@link LINK_STREAM_WINDOW_BYTES} that the receiver has not read, so what waits for the pipe stays bounded too.
 */
export class CreditedOutgoingStream implements OutgoingLinkStream {
  readonly id: number;
  readonly #frame: (kind: number, payload?: Uint8Array) => void;
  readonly #onEnded: () => void;
  #credit = LINK_STREAM_WINDOW_BYTES;
  #wanted = true;
  #ended = false;
  #wake: (() => void) | undefined;

  /** `frame` sends a frame of this stream, `onEnded` hears that the stream sends no more. */
  constructor(id: number, frame: (kind: number, payload?: Uint8Array) => void, onEnded: () => void) {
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
      this.#frame(LINK_DATA, part);
    }
    return this.#wanted && !this.#ended;
  }

  end(): void {
    this.#finish(LINK_END);
  }

  abort(): void {
    this.#finish(LINK_ABORT);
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

  #finish(kind: number): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#frame(kind);
    this.#signal();
    this.#onEnded();
  }

  #signal(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
  }
}
