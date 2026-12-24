/** A text of a window's channel, or the stream that still brings it. */
type PendingText = string | ReadableStream<Uint8Array>;

/**
 * Delivers the texts of one window in the order of their messages: a short text must not overtake a
 * long one that is still on its way as a byte stream.
 */
export class WindowTexts {
  readonly #deliver: (text: string) => void;
  readonly #onFailed: () => void;
  readonly #waiting: PendingText[] = [];
  #reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  #delivering = false;
  #closed = false;

  /** `onFailed` hears that the stream of a text failed, so that the text is lost. */
  constructor(deliver: (text: string) => void, onFailed: () => void) {
    this.#deliver = deliver;
    this.#onFailed = onFailed;
  }

  push(text: PendingText): void {
    if (typeof text === "string" && !this.#delivering) {
      this.#deliver(text);
      return;
    }
    this.#waiting.push(text);
    if (!this.#delivering) void this.#run();
  }

  /** The window is gone: nothing is delivered any more, and the streams on their way are cancelled. */
  close(): void {
    this.#closed = true;
    void this.#reader?.cancel().catch(() => undefined);
    for (const text of this.#waiting.splice(0)) {
      if (typeof text !== "string") void text.cancel().catch(() => undefined);
    }
  }

  async #run(): Promise<void> {
    this.#delivering = true;
    for (let next = this.#waiting.shift(); next !== undefined; next = this.#waiting.shift()) {
      const text = typeof next === "string" ? next : await this.#read(next);
      if (this.#closed) break;
      if (text === undefined) this.#onFailed();
      else this.#deliver(text);
    }
    this.#delivering = false;
  }

  /** `undefined` when the stream failed. */
  async #read(stream: ReadableStream<Uint8Array>): Promise<string | undefined> {
    const decoder = new TextDecoder();
    const reader = stream.getReader();
    this.#reader = reader;
    let text = "";
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        text += decoder.decode(part.value, { stream: true });
      }
      return text + decoder.decode();
    } catch {
      return undefined;
    } finally {
      this.#reader = undefined;
    }
  }
}
