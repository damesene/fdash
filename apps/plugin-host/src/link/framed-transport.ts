import type { Readable, Writable } from "node:stream";
import { LinkFrameDecoder, nextStreamId } from "@fdash-app/contracts";
import { disconnected, LinkOutput } from "./link-output.ts";
import { IncomingLinkStream, OutgoingLinkStream } from "./link-streams.ts";
import {
  type IncomingBinaryStream,
  type MessageTransport,
  type OutgoingBinaryStream,
  StreamAbortedError,
} from "./message-transport.ts";

/**
 * {@link MessageTransport} over two pipes, a child's stdin and stdout (ADR-0014). Messages and byte streams
 * share them in the frames of `@fdash-app/contracts` `ipc/link-frames.ts`, which also holds the rules.
 */
export class FramedTransport implements MessageTransport {
  readonly #input: Readable;
  readonly #output: LinkOutput;
  readonly #onProblem: (problem: string) => void;
  readonly #outgoing = new Map<number, OutgoingLinkStream>();
  readonly #incoming = new Map<number, IncomingLinkStream>();
  readonly #messageListeners: ((message: unknown) => void)[] = [];
  readonly #streamListeners: ((stream: IncomingBinaryStream) => void)[] = [];
  readonly #disconnectListeners: (() => void)[] = [];
  /** The parts of a message that is not whole yet. */
  #message: Uint8Array[] = [];
  #nextId = 1;
  #disconnected = false;

  /** `onProblem` hears how one side broke the rules of the link, which ends it. */
  constructor(input: Readable, output: Writable, onProblem: (problem: string) => void) {
    this.#input = input;
    this.#output = new LinkOutput(output);
    this.#onProblem = onProblem;
    const decoder = new LinkFrameDecoder({
      message: (bytes, last) => this.#part(bytes, last),
      data: (id, bytes) => {
        if (!this.#stream(id).push(bytes)) this.#fail(`Stream ${id} exceeds its credit`);
      },
      end: (id) => this.#finish(id),
      abort: (id, reason) => this.#finish(id, new StreamAbortedError(reason)),
      // The stream may have ended meanwhile.
      credit: (id, bytes) => this.#outgoing.get(id)?.granted(bytes),
      close: () => this.close(),
      invalid: (reason) => this.#fail(reason),
    });
    input.on("data", (chunk: Buffer) => decoder.push(chunk));
    for (const event of ["end", "close", "error"]) input.on(event, () => this.close());
    // The peer went away; the input tells when, after the last the peer sent.
    output.on("error", () => this.#output.fail());
  }

  send(message: unknown): boolean {
    try {
      return this.#output.message(message);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      // The other side waits for it, so the link is of no use without it.
      this.#fail(`A message is too long to send: ${error.message}`);
      return false;
    }
  }

  onMessage(listener: (message: unknown) => void): void {
    this.#messageListeners.push(listener);
  }

  onConnect(listener: () => void): void {
    if (!this.#disconnected) queueMicrotask(listener);
  }

  onDisconnect(listener: () => void): void {
    if (this.#disconnected) queueMicrotask(listener);
    else this.#disconnectListeners.push(listener);
  }

  openStream(): OutgoingBinaryStream {
    const id = this.#nextId;
    this.#nextId = nextStreamId(id);
    const stream = new OutgoingLinkStream(id, this.#output, () => this.#outgoing.delete(id));
    if (this.#disconnected) stream.disconnect();
    else this.#outgoing.set(id, stream);
    return stream;
  }

  onStream(listener: (stream: IncomingBinaryStream) => void): void {
    this.#streamListeners.push(listener);
  }

  close(): void {
    if (this.#disconnected) return;
    this.#disconnected = true;
    this.#output.close();
    this.#input.destroy();
    for (const stream of this.#outgoing.values()) stream.disconnect();
    for (const stream of this.#incoming.values()) stream.finish(disconnected());
    this.#outgoing.clear();
    this.#incoming.clear();
    for (const listener of this.#disconnectListeners.splice(0)) listener();
  }

  #fail(problem: string): void {
    if (this.#disconnected) return;
    this.#onProblem(problem);
    this.close();
  }

  #part(bytes: Uint8Array, last: boolean): void {
    if (this.#disconnected) return;
    this.#message.push(bytes);
    if (!last) return;
    const whole = this.#message.length === 1 ? bytes : Buffer.concat(this.#message);
    this.#message = [];
    let message: unknown;
    try {
      message = JSON.parse(UTF8.decode(whole));
    } catch {
      this.#fail("A message that is not JSON in UTF-8");
      return;
    }
    for (const listener of this.#messageListeners) listener(message);
  }

  #finish(id: number, error?: Error): void {
    this.#stream(id).finish(error);
    this.#incoming.delete(id);
  }

  #stream(id: number): IncomingLinkStream {
    let stream = this.#incoming.get(id);
    if (stream === undefined) {
      stream = new IncomingLinkStream(id, (bytes) => this.#output.credit(id, bytes));
      // After the end its bytes would look like a new stream.
      if (this.#disconnected) return stream;
      this.#incoming.set(id, stream);
      for (const listener of this.#streamListeners) listener(stream);
    }
    return stream;
  }
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
