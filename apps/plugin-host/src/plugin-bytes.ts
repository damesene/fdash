import { pluginRuntime } from "@fdash-app/contracts";
import {
  type IncomingBinaryStream,
  type OutgoingBinaryStream,
  StreamAbortedError,
} from "./link/message-transport.ts";

/** The part of the process link the byte streams use. */
export interface StreamLink {
  openStream(): OutgoingBinaryStream;
  onStream(listener: (stream: IncomingBinaryStream) => void): void;
}

interface Incoming {
  readonly iterator: AsyncIterator<Uint8Array>;
  readonly stream: IncomingBinaryStream;
  rest: Uint8Array | undefined;
}

/** Fails a `bytes` call with a WIT `plugin-error`. */
export type BytesFailure = (code: pluginRuntime.ErrorCode, message: string) => never;

/**
 * The WIT `bytes` interface inside the plugin process (`@local`, ADR-0023): incoming streams the
 * host announced by id in a result (`files.read`, `source.read`) are read chunk by chunk, outgoing
 * streams are opened for a call and announced with `$/stream` at once, so the host reads while the
 * plugin writes. Bytes never travel in a JSON message (ADR-0014).
 */
export class PluginBytes implements pluginRuntime.HostBytes {
  readonly #link: StreamLink;
  readonly #announce: (call: number, stream: number) => void;
  readonly #fail: BytesFailure;
  readonly #incoming = new Map<number, Incoming>();
  readonly #waiting = new Map<number, (stream: Incoming) => void>();
  readonly #outgoing = new Map<number, OutgoingBinaryStream>();

  constructor(link: StreamLink, announce: (call: number, stream: number) => void, fail: BytesFailure) {
    this.#link = link;
    this.#announce = announce;
    this.#fail = fail;
    link.onStream((stream) => {
      const incoming = { iterator: stream[Symbol.asyncIterator](), stream, rest: undefined };
      const waiter = this.#waiting.get(stream.id);
      this.#waiting.delete(stream.id);
      this.#incoming.set(stream.id, incoming);
      waiter?.(incoming);
    });
  }

  open(call: number): Promise<number> {
    const stream = this.#link.openStream();
    this.#outgoing.set(stream.id, stream);
    this.#announce(call, stream.id);
    return Promise.resolve(stream.id);
  }

  async read(streamId: number, maxBytes: number): Promise<Uint8Array> {
    const incoming = this.#incoming.get(streamId) ?? (await this.#arrival(streamId));
    const limit = Math.max(1, maxBytes);
    let chunk = incoming.rest;
    incoming.rest = undefined;
    if (chunk === undefined) {
      let next: IteratorResult<Uint8Array>;
      try {
        next = await incoming.iterator.next();
      } catch (error) {
        this.#incoming.delete(streamId);
        return this.#fail(
          codeOf(error),
          `The stream failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (next.done === true) {
        this.#incoming.delete(streamId);
        return new Uint8Array(0);
      }
      chunk = next.value;
    }
    if (chunk.length > limit) {
      incoming.rest = chunk.subarray(limit);
      return chunk.subarray(0, limit);
    }
    return chunk;
  }

  cancel(streamId: number): void {
    const incoming = this.#incoming.get(streamId);
    this.#incoming.delete(streamId);
    incoming?.stream.cancel();
  }

  async write(streamId: number, data: Uint8Array): Promise<void> {
    await this.#outgoingStream(streamId).write(data);
  }

  async finish(streamId: number): Promise<void> {
    const stream = this.#outgoingStream(streamId);
    this.#outgoing.delete(streamId);
    await stream.end();
  }

  abort(streamId: number): void {
    this.#outgoing.get(streamId)?.abort();
    this.#outgoing.delete(streamId);
  }

  #outgoingStream(streamId: number): OutgoingBinaryStream {
    return this.#outgoing.get(streamId) ?? this.#fail("invalidInput", `No open outgoing stream ${streamId}`);
  }

  /** A stream named in a result whose first frame has not arrived yet. */
  #arrival(streamId: number): Promise<Incoming> {
    if (this.#waiting.has(streamId)) this.#fail("invalidInput", `Stream ${streamId} is already being read`);
    return new Promise((resolve) => this.#waiting.set(streamId, resolve));
  }
}

/** The core gives the place of the code in the WIT's list, from 1. */
function codeOf(error: unknown): pluginRuntime.ErrorCode {
  const reason = error instanceof StreamAbortedError ? error.reason : 0;
  return pluginRuntime.ErrorCodeSchema.options[reason - 1] ?? "ioError";
}
