import {
  BYTE_FRAME_MAX_BYTES,
  BYTE_FRAME_WINDOW,
  type ByteChannelFrame,
  ByteChannelFrameSchema,
} from "@fdash-app/contracts";
import type { ChannelMessage, ChannelPort } from "./channel-port.ts";

/** The status and headers that start a response on a scheme request's port. */
export interface ByteChannelHead {
  readonly status: number;
  readonly headers: readonly (readonly [string, string])[];
}

export interface ByteChannelHandlers {
  /** The responder's `head` frame (the requesting side only). */
  readonly onHead?: (head: ByteChannelHead) => void;
  /** The other side stopped reading what this side sends. */
  readonly onCancel?: () => void;
}

/**
 * One scheme request's port (ADR-0006, ADR-0014): a body in each direction, as byte frames of at
 * most {@link BYTE_FRAME_MAX_BYTES} between JSON control frames (`ByteChannelFrameSchema`). A sender
 * has at most {@link BYTE_FRAME_WINDOW} frames outstanding and waits for `credit`, which the
 * receiver grants as its reader takes frames, so a large file streams with bounded memory and a
 * slow reader slows the source. Either side may stop: `cancel` ends the other's sending.
 */
export class ByteChannel {
  readonly #port: ChannelPort;
  readonly #handlers: ByteChannelHandlers;
  readonly #queue: Uint8Array[] = [];
  #incomingState: "open" | "ended" | "failed" | "cancelled" = "open";
  #incomingError = "";
  #wakeReader: (() => void) | undefined;
  #credit = BYTE_FRAME_WINDOW;
  #wakeSender: (() => void) | undefined;
  #sendCancelled = false;
  readonly incoming: ReadableStream<Uint8Array>;

  constructor(port: ChannelPort, handlers: ByteChannelHandlers = {}) {
    this.#port = port;
    this.#handlers = handlers;
    this.incoming = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => this.#pull(controller),
        cancel: () => {
          if (this.#incomingState !== "open") return;
          this.#incomingState = "cancelled";
          this.#queue.length = 0;
          this.#control({ type: "cancel" });
        },
      },
      // Pulled only when the consumer reads, so credit follows what was really consumed.
      { highWaterMark: 0 },
    );
    port.onMessage((message) => this.#receive(message));
    port.onClose(() => {
      if (this.#incomingState === "open") this.#failIncoming("The other side closed the channel");
      this.#stopSending();
    });
  }

  /** Starts the response (responder side). */
  head(head: ByteChannelHead): void {
    this.#control({
      type: "head",
      status: head.status,
      headers: head.headers.map(([name, value]) => [name, value]),
    });
  }

  /**
   * Sends `source` as byte frames, then `end`; resolves `false` when the other side cancelled (the
   * source is then released) and throws only for a bug. A failing source sends `error`.
   */
  async send(source: AsyncIterable<Uint8Array>): Promise<boolean> {
    const iterator = source[Symbol.asyncIterator]();
    try {
      for (;;) {
        if (this.#sendCancelled) return false;
        let next: IteratorResult<Uint8Array>;
        try {
          next = await iterator.next();
        } catch (error) {
          this.fail(String(error));
          return true;
        }
        if (next.done === true) break;
        for (let offset = 0; offset < next.value.byteLength; offset += BYTE_FRAME_MAX_BYTES) {
          if (!(await this.#takeCredit())) return false;
          // A copy of its own: the source may reuse its buffer, and a view would send the whole one.
          this.#port.post(next.value.slice(offset, offset + BYTE_FRAME_MAX_BYTES));
        }
      }
      if (this.#sendCancelled) return false;
      this.#control({ type: "end" });
      return true;
    } finally {
      if (this.#sendCancelled) await iterator.return?.().catch(() => undefined);
    }
  }

  /** Ends what this side sends with an error (after `head`: the body ends short). */
  fail(message: string): void {
    this.#control({ type: "error", message: message.slice(0, 1000) });
  }

  close(): void {
    this.#stopSending();
    this.#port.close();
  }

  async #pull(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    for (;;) {
      const frame = this.#queue.shift();
      if (frame !== undefined) {
        controller.enqueue(frame);
        this.#control({ type: "credit", frames: 1 });
        return;
      }
      if (this.#incomingState === "ended") {
        controller.close();
        return;
      }
      if (this.#incomingState === "failed") {
        controller.error(new Error(this.#incomingError));
        return;
      }
      if (this.#incomingState === "cancelled") return;
      await new Promise<void>((resolve) => {
        this.#wakeReader = resolve;
      });
    }
  }

  async #takeCredit(): Promise<boolean> {
    while (this.#credit === 0 && !this.#sendCancelled) {
      await new Promise<void>((resolve) => {
        this.#wakeSender = resolve;
      });
    }
    if (this.#sendCancelled) return false;
    this.#credit -= 1;
    return true;
  }

  #receive(message: ChannelMessage): void {
    if (typeof message !== "string") {
      // More frames than the window allows, or after the end, break the protocol.
      if (this.#incomingState !== "open") return;
      if (this.#queue.length >= BYTE_FRAME_WINDOW || message.byteLength > BYTE_FRAME_MAX_BYTES) {
        this.#failIncoming("Byte frames beyond the window");
        this.#control({ type: "cancel" });
        return;
      }
      this.#queue.push(message);
      this.#wake();
      return;
    }
    const frame = parseFrame(message);
    if (frame === undefined) {
      this.#failIncoming("Invalid control frame");
      return;
    }
    switch (frame.type) {
      case "head":
        this.#handlers.onHead?.({ status: frame.status, headers: frame.headers });
        return;
      case "end":
        if (this.#incomingState === "open") this.#incomingState = "ended";
        this.#wake();
        return;
      case "error":
        this.#failIncoming(frame.message);
        return;
      case "credit":
        this.#credit = Math.min(BYTE_FRAME_WINDOW, this.#credit + frame.frames);
        this.#wakeSender?.();
        return;
      case "cancel":
        this.#stopSending();
        this.#handlers.onCancel?.();
        return;
    }
  }

  #failIncoming(message: string): void {
    if (this.#incomingState !== "open") return;
    this.#incomingState = "failed";
    this.#incomingError = message;
    this.#wake();
  }

  #stopSending(): void {
    this.#sendCancelled = true;
    this.#wakeSender?.();
  }

  #wake(): void {
    const wake = this.#wakeReader;
    this.#wakeReader = undefined;
    wake?.();
  }

  #control(frame: ByteChannelFrame): void {
    this.#port.post(JSON.stringify(frame));
  }
}

function parseFrame(text: string): ByteChannelFrame | undefined {
  try {
    const parsed = ByteChannelFrameSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
