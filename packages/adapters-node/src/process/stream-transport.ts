import type { Readable, Writable } from "node:stream";
import type { IncomingBinaryStream, MessageTransport, OutgoingBinaryStream } from "@fdash-app/application";

/**
 * Binary frames on a dedicated pipe: `[u32 streamId][u32 length][length raw bytes]`, big endian.
 * `length` 0 ends a stream, {@link ABORT} fails it. Payload bytes are written as they are: the only
 * overhead is 8 bytes per frame.
 */
const HEADER = 8;
const ABORT = 0xffff_ffff;
/** Larger writes are split so one stream cannot hold the pipe for long. */
const MAX_FRAME = 1 << 20;
/** Incoming bytes buffered across all streams before the pipe is paused. */
const MAX_BUFFERED = 8 << 20;
const EMPTY = Buffer.alloc(0);

/** How the JSON side of a link is reached (fork IPC here; stdio lines in another adapter). */
export interface JsonChannel {
  send(message: unknown): boolean;
  onMessage(listener: (message: unknown) => void): void;
  onDisconnect(listener: () => void): void;
  isConnected(): boolean;
  close(): void;
}

/**
 * {@link MessageTransport} over a JSON channel plus one outgoing and one incoming byte pipe. Used
 * by both sides of a forked process (ADR-0014).
 */
export class StreamTransport implements MessageTransport {
  readonly #json: JsonChannel;
  readonly #out: Writable;
  readonly #in: Readable;
  readonly #incoming = new Map<number, IncomingQueue>();
  readonly #streamListeners: ((stream: IncomingBinaryStream) => void)[] = [];
  readonly #disconnectListeners: (() => void)[] = [];
  #nextId = 1;
  #header: Buffer = EMPTY;
  #frame: { readonly queue: IncomingQueue; remaining: number } | undefined;
  #buffered = 0;
  #disconnected = false;

  constructor(json: JsonChannel, out: Writable, input: Readable) {
    this.#json = json;
    this.#out = out;
    this.#in = input;
    json.onDisconnect(() => this.#disconnect());
    out.on("error", () => this.#disconnect());
    input.on("error", () => this.#disconnect());
    input.on("data", (chunk: Buffer) => this.#receive(chunk));
  }

  send(message: unknown): boolean {
    return !this.#disconnected && this.#json.send(message);
  }

  onMessage(listener: (message: unknown) => void): void {
    this.#json.onMessage(listener);
  }

  onConnect(listener: () => void): void {
    if (this.#json.isConnected()) {
      queueMicrotask(listener);
    }
  }

  onDisconnect(listener: () => void): void {
    if (this.#disconnected) {
      queueMicrotask(listener);
      return;
    }
    this.#disconnectListeners.push(listener);
  }

  openStream(): OutgoingBinaryStream {
    const id = this.#nextId;
    this.#nextId = id === ABORT - 1 ? 1 : id + 1;
    let done = false;
    const writeFrame = (length: number, payload?: Uint8Array): Promise<void> => {
      if (this.#disconnected) {
        return Promise.reject(new Error("Transport disconnected"));
      }
      const header = Buffer.allocUnsafe(HEADER);
      header.writeUInt32BE(id, 0);
      header.writeUInt32BE(length, 4);
      const headerFlushed = this.#out.write(header);
      const flushed = payload === undefined ? headerFlushed : this.#out.write(payload);
      return flushed ? Promise.resolve() : this.#drained();
    };
    return {
      id,
      write: async (chunk) => {
        if (done) throw new Error("Stream already ended");
        for (let offset = 0; offset < chunk.length; offset += MAX_FRAME) {
          const part = chunk.subarray(offset, Math.min(chunk.length, offset + MAX_FRAME));
          await writeFrame(part.length, part);
        }
      },
      end: async () => {
        if (done) return;
        done = true;
        await writeFrame(0);
      },
      abort: () => {
        if (done) return;
        done = true;
        writeFrame(ABORT).catch(() => undefined);
      },
    };
  }

  onStream(listener: (stream: IncomingBinaryStream) => void): void {
    this.#streamListeners.push(listener);
  }

  close(): void {
    this.#json.close();
    this.#out.end();
    this.#disconnect();
  }

  #drained(): Promise<void> {
    return new Promise((resolve, reject) => {
      const onDrain = (): void => {
        this.#out.off("close", onClose);
        resolve();
      };
      const onClose = (): void => {
        this.#out.off("drain", onDrain);
        reject(new Error("Transport disconnected"));
      };
      this.#out.once("drain", onDrain);
      this.#out.once("close", onClose);
    });
  }

  /**
   * Parses frames without copying payload: bytes of the current frame are handed to its stream as
   * slices of the pipe's own chunks, as they arrive. Only a header split across chunks is copied.
   */
  #receive(chunk: Buffer): void {
    let offset = 0;
    while (offset < chunk.length) {
      if (this.#frame === undefined) {
        const needed = HEADER - this.#header.length;
        const part = chunk.subarray(offset, offset + needed);
        offset += part.length;
        this.#header =
          this.#header.length === 0 && part.length === HEADER ? part : Buffer.concat([this.#header, part]);
        if (this.#header.length < HEADER) {
          return;
        }
        const id = this.#header.readUInt32BE(0);
        const length = this.#header.readUInt32BE(4);
        this.#header = EMPTY;
        if (length === 0 || length === ABORT) {
          this.#queue(id).finish(length === ABORT ? new Error("Stream aborted by sender") : undefined);
          this.#incoming.delete(id);
          continue;
        }
        this.#frame = { queue: this.#queue(id), remaining: length };
        continue;
      }
      const frame = this.#frame;
      const take = Math.min(frame.remaining, chunk.length - offset);
      if (!frame.queue.cancelled) {
        this.#buffered += take;
        frame.queue.push(chunk.subarray(offset, offset + take));
      }
      offset += take;
      frame.remaining -= take;
      if (frame.remaining === 0) {
        this.#frame = undefined;
      }
    }
    if (this.#buffered > MAX_BUFFERED) {
      this.#in.pause();
    }
  }

  #consumed(bytes: number): void {
    this.#buffered -= bytes;
    if (this.#buffered <= MAX_BUFFERED / 2 && this.#in.isPaused()) {
      this.#in.resume();
    }
  }

  #queue(id: number): IncomingQueue {
    let queue = this.#incoming.get(id);
    if (queue === undefined) {
      queue = new IncomingQueue(id, (bytes) => this.#consumed(bytes));
      this.#incoming.set(id, queue);
      for (const listener of this.#streamListeners) {
        listener(queue);
      }
    }
    return queue;
  }

  #disconnect(): void {
    if (this.#disconnected) {
      return;
    }
    this.#disconnected = true;
    // Release the outgoing pipe too: the peer may read it with a blocking read in Node's thread pool
    // (a child's file stream on its descriptor), which only an end of file ends, and a process
    // with such a read pending cannot exit.
    this.#out.end();
    for (const queue of this.#incoming.values()) {
      queue.finish(new Error("Transport disconnected"));
    }
    this.#incoming.clear();
    for (const listener of this.#disconnectListeners.splice(0)) {
      listener();
    }
  }
}

class IncomingQueue implements IncomingBinaryStream {
  readonly id: number;
  cancelled = false;
  readonly #chunks: Buffer[] = [];
  readonly #consumed: (bytes: number) => void;
  #end: { error?: Error } | undefined;
  #wake: (() => void) | undefined;

  constructor(id: number, consumed: (bytes: number) => void) {
    this.id = id;
    this.#consumed = consumed;
  }

  push(chunk: Buffer): void {
    this.#chunks.push(chunk);
    this.#signal();
  }

  finish(error?: Error): void {
    if (this.#end === undefined) {
      this.#end = error === undefined ? {} : { error };
      this.#signal();
    }
  }

  cancel(): void {
    this.cancelled = true;
    const dropped = this.#chunks.splice(0).reduce((sum, chunk) => sum + chunk.length, 0);
    this.#consumed(dropped);
    this.finish();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    for (;;) {
      const chunk = this.#chunks.shift();
      if (chunk !== undefined) {
        this.#consumed(chunk.length);
        yield chunk;
        continue;
      }
      if (this.#end !== undefined) {
        if (this.#end.error !== undefined && !this.cancelled) throw this.#end.error;
        return;
      }
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
  }

  #signal(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
  }
}
