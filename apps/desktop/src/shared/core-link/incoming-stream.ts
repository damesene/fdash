import { BYTE_FRAME_MAX_BYTES, LINK_STREAM_WINDOW_BYTES } from "@fdash-app/contracts";

export interface IncomingLinkStreamHandlers {
  /** The reader took `bytes`: the sender may send as many again. */
  readonly onCredit: (bytes: number) => void;
  /** The reader stopped before the end. */
  readonly onCancel: () => void;
}

/**
 * The receiving side of a stream with credit (`desktop-link.ts`). Bytes that arrive before somebody
 * reads wait here. Credit follows what the reader took, in steps of at least one frame.
 */
export class CreditedIncomingStream {
  readonly readable: ReadableStream<Uint8Array>;
  readonly #handlers: IncomingLinkStreamHandlers;
  readonly #queue: Uint8Array[] = [];
  #unread = 0;
  #ungranted = 0;
  #state: "open" | "ended" | "failed" | "cancelled" = "open";
  #failure = "";
  #wake: (() => void) | undefined;

  constructor(handlers: IncomingLinkStreamHandlers) {
    this.#handlers = handlers;
    this.readable = new ReadableStream<Uint8Array>(
      { pull: (controller) => this.#pull(controller), cancel: () => this.#cancel() },
      // Pulled only when the consumer reads, so credit follows what was really consumed.
      { highWaterMark: 0 },
    );
  }

  /** Takes bytes from the pipe; `false` when the sender exceeds its credit. */
  push(bytes: Uint8Array): boolean {
    // What was on its way when the reader stopped is dropped.
    if (this.#state !== "open") return true;
    this.#unread += bytes.length;
    if (this.#unread + this.#ungranted > LINK_STREAM_WINDOW_BYTES) return false;
    this.#queue.push(bytes);
    this.#signal();
    return true;
  }

  /** The sender ended the stream; what waits is still read. */
  end(): void {
    if (this.#state === "open") this.#state = "ended";
    this.#signal();
  }

  /** The sender or the link failed the stream; what waits is still read. */
  fail(message: string): void {
    if (this.#state !== "open") return;
    this.#state = "failed";
    this.#failure = message;
    this.#signal();
  }

  async #pull(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    while (this.#queue.length === 0 && this.#state === "open") {
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
    const chunk = this.#queue.shift();
    if (chunk !== undefined) {
      controller.enqueue(chunk);
      this.#taken(chunk.length);
    } else if (this.#state === "ended") {
      controller.close();
    } else if (this.#state === "failed") {
      controller.error(new Error(this.#failure));
    }
  }

  #taken(bytes: number): void {
    this.#unread -= bytes;
    this.#ungranted += bytes;
    if (this.#state !== "open" || this.#ungranted < BYTE_FRAME_MAX_BYTES) return;
    const granted = this.#ungranted;
    this.#ungranted = 0;
    this.#handlers.onCredit(granted);
  }

  #cancel(): void {
    const open = this.#state === "open";
    this.#state = "cancelled";
    this.#queue.length = 0;
    this.#signal();
    if (open) this.#handlers.onCancel();
  }

  #signal(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
  }
}
