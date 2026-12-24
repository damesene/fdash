import type { Readable, Writable } from "node:stream";
import {
  encodeFrameHeader,
  FRAME_ABORT,
  FRAME_END,
  FrameDecoder,
  MAX_BUFFERED_BYTES,
  MAX_FRAME_PAYLOAD,
  nextStreamId,
} from "@fdash-app/contracts";
import type { IncomingBinaryStream, MessageTransport, OutgoingBinaryStream } from "../message-transport.ts";

/** How long the incoming bytes of a peer that went away may take to end (see `#peerGone`). */
const DRAIN_TIMEOUT_MS = 5_000;
/**
 * What may be read above `MAX_BUFFERED_BYTES` once the peer is gone. All it can have left is what the
 * pipe holds (hundreds of KiB) and the chunks it was writing, so only a peer that goes on writing
 * after it closed its JSON side reaches this.
 */
const LAST_BYTES = MAX_BUFFERED_BYTES;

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
 * by both sides of a forked process (ADR-0014). The bytes on the pipes are the frames of
 * `@fdash-app/contracts` `ipc/framing.ts` (G16), which also holds the rules a peer follows.
 */
export class StreamTransport implements MessageTransport {
  readonly #json: JsonChannel;
  readonly #out: Writable;
  readonly #in: Readable;
  readonly #incoming = new Map<number, IncomingQueue>();
  readonly #streamListeners: ((stream: IncomingBinaryStream) => void)[] = [];
  readonly #disconnectListeners: (() => void)[] = [];
  readonly #decoder: FrameDecoder;
  #nextId = 1;
  #buffered = 0;
  /** Unread bytes above which the input is paused. */
  #mostBuffered = MAX_BUFFERED_BYTES;
  #disconnected = false;
  /** The peer's JSON side is gone; its bytes may still be on the way in (see {@link #peerGone}). */
  #closing = false;
  #inputEnded = false;

  constructor(json: JsonChannel, out: Writable, input: Readable) {
    this.#json = json;
    this.#out = out;
    this.#in = input;
    this.#decoder = new FrameDecoder({
      data: (id, bytes) => this.#data(id, bytes),
      end: (id) => this.#finish(id),
      abort: (id) => this.#finish(id, new Error("Stream aborted by sender")),
      // Bytes that are not frames: the peer is broken, so the link ends.
      invalid: () => this.close(),
    });
    json.onDisconnect(() => this.#peerGone());
    out.on("error", () => this.#disconnect());
    input.on("error", () => this.#disconnect());
    input.on("data", (chunk: Buffer) => this.#receive(chunk));
    const ended = (): void => {
      this.#inputEnded = true;
      if (this.#closing) this.#disconnect();
    };
    input.on("end", ended);
    input.on("close", ended);
  }

  send(message: unknown): boolean {
    return !this.#disconnected && !this.#closing && this.#json.send(message);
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
    this.#nextId = nextStreamId(id);
    let done = false;
    const writeFrame = (length: number, payload?: Uint8Array): Promise<void> => {
      if (this.#disconnected) {
        return Promise.reject(new Error("Transport disconnected"));
      }
      const header = encodeFrameHeader(id, length);
      if (payload === undefined) {
        return this.#out.write(header) ? Promise.resolve() : this.#drained();
      }
      // Header and payload leave in one vectored write: written apart, the 8-byte header costs its
      // own system call (a thread pool round trip on a file stream) while the pipe runs empty.
      this.#out.cork();
      this.#out.write(header);
      const flushed = this.#out.write(payload);
      this.#out.uncork();
      return flushed ? Promise.resolve() : this.#drained();
    };
    return {
      id,
      write: async (chunk) => {
        if (done) throw new Error("Stream already ended");
        for (let offset = 0; offset < chunk.length; offset += MAX_FRAME_PAYLOAD) {
          const part = chunk.subarray(offset, Math.min(chunk.length, offset + MAX_FRAME_PAYLOAD));
          await writeFrame(part.length, part);
        }
      },
      end: async () => {
        if (done) return;
        done = true;
        await writeFrame(FRAME_END);
      },
      abort: () => {
        if (done) return;
        done = true;
        writeFrame(FRAME_ABORT).catch(() => undefined);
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

  /** Frames are parsed without copying payload ({@link FrameDecoder}). */
  #receive(chunk: Buffer): void {
    // Its streams have failed; more of their bytes would look like new streams.
    if (this.#disconnected) return;
    this.#decoder.push(chunk);
    if (this.#buffered > this.#mostBuffered) {
      this.#in.pause();
    }
  }

  #data(id: number, bytes: Uint8Array): void {
    const queue = this.#queue(id);
    if (queue.cancelled) return;
    this.#buffered += bytes.length;
    queue.push(bytes);
  }

  #finish(id: number, error?: Error): void {
    this.#queue(id).finish(error);
    this.#incoming.delete(id);
  }

  #consumed(bytes: number): void {
    this.#buffered -= bytes;
    this.#resumeInput();
  }

  #resumeInput(): void {
    if (this.#buffered <= this.#mostBuffered - MAX_BUFFERED_BYTES / 2 && this.#in.isPaused()) {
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

  /**
   * The JSON channel closed (the peer exited or closed the link). JSON and bytes travel on
   * independent pipes, so frames the peer wrote before it went may still be unread: the link ends
   * only when the incoming byte pipe has ended too, and every stream that completed on it before
   * still completes, however slow its reader is: the pipe is read on although much is unread
   * ({@link LAST_BYTES}). Nothing is sent any more. A pipe that does not end (something the peer
   * started holds it open) ends the link after {@link DRAIN_TIMEOUT_MS}.
   */
  #peerGone(): void {
    if (this.#disconnected || this.#closing) return;
    if (this.#inputEnded) {
      this.#disconnect();
      return;
    }
    this.#closing = true;
    this.#mostBuffered += LAST_BYTES;
    this.#resumeInput();
    this.#out.end();
    setTimeout(() => this.#disconnect(), DRAIN_TIMEOUT_MS).unref();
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
    // Nobody reads it any more: a pipe left paused would stay open for good.
    this.#in.destroy();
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
  readonly #chunks: Uint8Array[] = [];
  readonly #consumed: (bytes: number) => void;
  #end: { error?: Error } | undefined;
  #wake: (() => void) | undefined;

  constructor(id: number, consumed: (bytes: number) => void) {
    this.id = id;
    this.#consumed = consumed;
  }

  push(chunk: Uint8Array): void {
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
