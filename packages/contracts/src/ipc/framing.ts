/**
 * Binary stream framing of every process link (ADR-0014, G16): the one definition of the byte
 * format that server, job workers, plugin sandboxes and plugin hosts speak on their byte pipes, so
 * a peer in another language (a Rust worker over stdio) implements exactly this.
 *
 * Wire format. Each direction of a link has its own byte pipe carrying frames:
 *
 * ```
 * [u32 streamId][u32 length][length raw bytes]     all integers big endian
 * ```
 *
 * - `length` 1 to {@link MAX_FRAME_PAYLOAD}: payload bytes of the stream, as they are (no encoding).
 * - `length` {@link FRAME_END} (0): the stream ended normally; no payload follows.
 * - `length` {@link FRAME_ABORT} (0xFFFFFFFF): the sender failed the stream; no payload follows.
 * - Any other length, or stream id 0, is a protocol error: the receiver closes the link.
 *
 * Stream ids. Each direction has its own id space: the sender picks ids from 1 to
 * {@link MAX_STREAM_ID} in order and wraps to 1 ({@link nextStreamId}); 0 is reserved and
 * {@link FRAME_ABORT} is never an id. The first frame with a new id opens that stream at the
 * receiver; an id is used again only after its stream ended (the wrap comes after four billion
 * streams).
 *
 * Rules every implementation follows:
 * - Announcement order: a JSON message on the link names a stream by its id, but JSON and bytes
 *   travel on independent channels, so the receiver accepts the announcement before or after the
 *   stream's first frame (a stream that arrives first waits to be claimed).
 * - Interleaving: a sender splits a write into frames of at most {@link MAX_FRAME_PAYLOAD} bytes, so
 *   streams of one direction interleave and one stream never holds the pipe for long.
 * - Backpressure: the receiver stops reading the pipe while more than {@link MAX_BUFFERED_BYTES}
 *   are buffered across its streams and reads again below half of it. A receiver must therefore
 *   consume or cancel every incoming stream, or the whole direction stalls; a stream announced for
 *   a call that ended without claiming it is cancelled.
 *   The desktop app's link to a native core is the exception: there each stream has credit
 *   (`desktop-link.ts`), and the pipe is never paused.
 * - Cancel: a receiver that cancels a stream drops its remaining bytes. The framing has no
 *   receiver-to-sender signal; the protocol on the JSON channel tells the sender to stop (a job's
 *   `cancel`, a plugin call ending).
 * - Abort: an aborted stream fails at the receiver with a generic error; the reason, when one is
 *   useful, travels as a JSON message of the protocol on the link.
 * - Disconnect: when the link ends, every open stream of both directions fails.
 *
 * Plain TypeScript with `Uint8Array` and `DataView` (no Node built-ins), so both the Node adapter
 * and tests use the same code. The decoder hands payloads on as views of the chunks it was given,
 * never copies; only a header split across two chunks is copied.
 */

/** Bytes of a frame header: stream id and length, each a big-endian u32. */
export const FRAME_HEADER_BYTES = 8;

/** The length that ends a stream normally. */
export const FRAME_END = 0;

/** The length that fails a stream. */
export const FRAME_ABORT = 0xffff_ffff;

/** Most payload bytes in one frame (1 MiB); larger writes are split. */
export const MAX_FRAME_PAYLOAD = 1 << 20;

/** The highest stream id; after it a sender wraps to 1. */
export const MAX_STREAM_ID = 0xffff_fffe;

/** Bytes a receiver buffers across all streams of a direction before it pauses reading (8 MiB). */
export const MAX_BUFFERED_BYTES = 8 << 20;

/** The id a sender uses after `id`: ids run from 1 to {@link MAX_STREAM_ID} and wrap to 1. */
export function nextStreamId(id: number): number {
  return id >= MAX_STREAM_ID ? 1 : id + 1;
}

/**
 * The header of a frame of stream `streamId` with `length` payload bytes ({@link FRAME_END} or
 * {@link FRAME_ABORT} for the end frames). Throws on an id or length outside the format: that is a
 * bug of the sender, never input from a peer.
 */
export function encodeFrameHeader(streamId: number, length: number): Uint8Array {
  if (!Number.isInteger(streamId) || streamId < 1 || streamId > MAX_STREAM_ID) {
    throw new RangeError(`Stream id ${streamId} is outside 1..${MAX_STREAM_ID}`);
  }
  if (length !== FRAME_ABORT && (!Number.isInteger(length) || length < 0 || length > MAX_FRAME_PAYLOAD)) {
    throw new RangeError(`Frame length ${length} is outside 0..${MAX_FRAME_PAYLOAD}`);
  }
  const header = new Uint8Array(FRAME_HEADER_BYTES);
  const view = new DataView(header.buffer);
  view.setUint32(0, streamId);
  view.setUint32(4, length);
  return header;
}

/** What a {@link FrameDecoder} reports while it reads a pipe. */
export interface FrameSink {
  /** Payload bytes of stream `streamId`: a view of the pushed chunk, valid as long as it is. */
  data(streamId: number, bytes: Uint8Array): void;
  /** The stream ended normally. */
  end(streamId: number): void;
  /** The sender failed the stream. */
  abort(streamId: number): void;
  /** The bytes are not frames of this format; the receiver closes the link. Reported once. */
  invalid(reason: string): void;
}

/**
 * Reads frames from the chunks of one pipe, in order, however the chunks split them. After
 * {@link FrameSink.invalid} it ignores everything.
 */
export class FrameDecoder {
  readonly #sink: FrameSink;
  readonly #header = new Uint8Array(FRAME_HEADER_BYTES);
  #headerBytes = 0;
  /** The stream of the frame whose payload is being read and the bytes still to come. */
  #frame: { readonly streamId: number; remaining: number } | undefined;
  #failed = false;

  constructor(sink: FrameSink) {
    this.#sink = sink;
  }

  /** Whether the decoder met bytes that are not frames. */
  get failed(): boolean {
    return this.#failed;
  }

  push(chunk: Uint8Array): void {
    let offset = 0;
    while (offset < chunk.length && !this.#failed) {
      const frame = this.#frame;
      if (frame !== undefined) {
        const take = Math.min(frame.remaining, chunk.length - offset);
        frame.remaining -= take;
        if (frame.remaining === 0) this.#frame = undefined;
        this.#sink.data(frame.streamId, chunk.subarray(offset, offset + take));
        offset += take;
        continue;
      }
      offset = this.#readHeader(chunk, offset);
    }
  }

  /** Reads (the rest of) a header from `offset`; returns the offset after what it read. */
  #readHeader(chunk: Uint8Array, offset: number): number {
    let view: DataView;
    let next: number;
    if (this.#headerBytes === 0 && chunk.length - offset >= FRAME_HEADER_BYTES) {
      view = new DataView(chunk.buffer, chunk.byteOffset + offset, FRAME_HEADER_BYTES);
      next = offset + FRAME_HEADER_BYTES;
    } else {
      const take = Math.min(FRAME_HEADER_BYTES - this.#headerBytes, chunk.length - offset);
      this.#header.set(chunk.subarray(offset, offset + take), this.#headerBytes);
      this.#headerBytes += take;
      next = offset + take;
      if (this.#headerBytes < FRAME_HEADER_BYTES) return next;
      this.#headerBytes = 0;
      view = new DataView(this.#header.buffer);
    }
    this.#frameHeader(view.getUint32(0), view.getUint32(4));
    return next;
  }

  #frameHeader(streamId: number, length: number): void {
    if (streamId === 0 || streamId > MAX_STREAM_ID) {
      this.#fail(`Frame with the reserved stream id ${streamId}`);
    } else if (length === FRAME_END) {
      this.#sink.end(streamId);
    } else if (length === FRAME_ABORT) {
      this.#sink.abort(streamId);
    } else if (length > MAX_FRAME_PAYLOAD) {
      this.#fail(`Frame of ${length} bytes, more than ${MAX_FRAME_PAYLOAD}`);
    } else {
      this.#frame = { streamId, remaining: length };
    }
  }

  #fail(reason: string): void {
    this.#failed = true;
    this.#sink.invalid(reason);
  }
}
