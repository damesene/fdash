/**
 * Bytes pushed by a producer (the zip writer) and pulled by a consumer (fdash's output stream),
 * one chunk at a time: `push` waits until the consumer took the previous chunk, so memory stays
 * bounded by one chunk. `close` ends the data, `fail` ends it with an error.
 */
export class ByteChannel implements AsyncIterable<Uint8Array> {
  #pending: Uint8Array | undefined;
  #done = false;
  #error: Error | undefined;
  #wakeConsumer: (() => void) | undefined;
  #wakeProducer: (() => void) | undefined;
  #cancelled = false;

  async push(chunk: Uint8Array): Promise<void> {
    if (this.#cancelled) throw new Error("The output was closed");
    while (this.#pending !== undefined) {
      await new Promise<void>((resolve) => {
        this.#wakeProducer = resolve;
      });
      if (this.#cancelled) throw new Error("The output was closed");
    }
    this.#pending = chunk;
    this.#wake();
  }

  close(): void {
    this.#done = true;
    this.#wake();
  }

  fail(error: unknown): void {
    this.#error = error instanceof Error ? error : new Error(String(error));
    this.#done = true;
    this.#wake();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    try {
      for (;;) {
        if (this.#pending !== undefined) {
          const chunk = this.#pending;
          this.#pending = undefined;
          this.#wakeProducer?.();
          this.#wakeProducer = undefined;
          yield chunk;
          continue;
        }
        if (this.#error !== undefined) throw this.#error;
        if (this.#done) return;
        await new Promise<void>((resolve) => {
          this.#wakeConsumer = resolve;
        });
      }
    } finally {
      this.#cancelled = true;
      this.#wakeProducer?.();
    }
  }

  #wake(): void {
    this.#wakeConsumer?.();
    this.#wakeConsumer = undefined;
  }
}
