/**
 * The frames of a process link over stdin and stdout (ADR-0014, amendment of 2026-12-24): the one
 * definition of what the Rust core and its children (job workers, plugin processes, and the core of the
 * desktop app as a child itself) write to each other.
 *
 * A link is two pipes that every system documents: the parent writes to the child's stdin and reads its
 * stdout. The child's stderr is no part of it and goes to the log. Messages and byte streams share the pipes:
 *
 * ```
 * [u8 0xFD][u8 kind][u16 sequence][u32 stream][u32 length][payload]     integers big endian
 * ```
 *
 * | kind                       | stream | length                                    | payload          |
 * | -------------------------- | ------ | ----------------------------------------- | ---------------- |
 * | {@link LINK_MESSAGE} (1)   | 0      | 1 to {@link MAX_LINK_MESSAGE_BYTES}       | JSON in UTF-8    |
 * | {@link LINK_DATA} (2)      | id     | 1 to {@link MAX_LINK_DATA_BYTES}          | bytes of a stream |
 * | {@link LINK_END} (3)       | id     | 0                                         | none             |
 * | {@link LINK_ABORT} (4)     | id     | why, 0 to {@link MAX_ABORT_REASON}        | none             |
 * | {@link LINK_CREDIT} (5)    | id     | granted bytes, 1 to {@link LINK_WINDOW_BYTES} | none         |
 * | {@link LINK_CLOSE} (6)     | 0      | 0                                         | none             |
 *
 * Rules every implementation follows:
 * - Foreign bytes never pass as part of the link. 0xFD is in no UTF-8 text, so printed text is refused at
 *   its first byte. `sequence` counts the frames of a direction from 0 and wraps after 65,535, so a whole
 *   frame that somebody else wrote is refused too, at the latest with the next frame of the real sender.
 *   Bytes that got into a payload shift everything after it, so the next header is wrong; a stream they
 *   are in fails, because its end never comes.
 * - A frame outside of this format is a protocol error: the receiver reports it, reads nothing more and
 *   closes the link. A pipe that ends, also within a frame, is a peer that went away.
 * - The receiver always reads, so no stream holds up a message or another stream. What it has to keep is
 *   limited by credit: a sender has at most {@link LINK_WINDOW_BYTES} of a stream unread at the receiver, which
 *   grants more as its reader takes bytes, in steps of {@link LINK_CREDIT_STEP_BYTES}. More than that is a
 *   protocol error. Bytes of a stream that its reader cancelled count as taken. Credit for a stream
 *   that has ended is ignored. Credit counts bytes of one stream only, so a receiver may also limit the memory of
 *   all streams together. The Rust core ends the link above 256 MiB, where every unread part counts 128 bytes more
 *   and every stream 2 KiB until its end has come and its reader is gone.
 * - The sender puts a message before all waiting frames of streams, so it waits for the frames under way
 *   only. Messages keep their order among themselves, and so do the frames of a stream.
 * - The number in {@link LINK_ABORT} says why the stream failed, 0 when the sender does not say. What the others mean is up
 *   to those who use the link: from the core to a plugin, 1 is the first value of `error-code` in the WIT.
 * - Each direction has its own stream ids: from 1 to {@link MAX_STREAM_ID} in order, then again from 1
 *   ({@link nextStreamId}). The first frame with a new id opens the stream. The message that names a
 *   stream may come before or after that frame.
 * - Either side ends the link with {@link LINK_CLOSE} as its last frame and closes its output; the other then does
 *   the same. The frame is needed because a Node process on Windows cannot close its stdout. Streams that have
 *   not ended by then fail. A child ends with its link.
 */

/** The first byte of every frame. */
export const LINK_FRAME_MARK = 0xfd;

export const LINK_FRAME_HEADER_BYTES = 12;

/** A whole message. */
export const LINK_MESSAGE = 1;
/** Bytes of a stream. */
export const LINK_DATA = 2;
/** The stream ended normally. */
export const LINK_END = 3;
/** The sender failed the stream. */
export const LINK_ABORT = 4;
/** The highest number that {@link LINK_ABORT} may give as the reason. */
export const MAX_ABORT_REASON = 255;
/** The receiver of a stream took bytes; as many more may be sent. */
export const LINK_CREDIT = 5;
/** The sender sends nothing more. */
export const LINK_CLOSE = 6;

/** The longest message (64 MiB). Content of files belongs into streams. */
export const MAX_LINK_MESSAGE_BYTES = 64 << 20;

/** Most bytes of a stream in one frame (256 KiB), so that a message soon gets its turn. */
export const MAX_LINK_DATA_BYTES = 256 << 10;

/** Most bytes of a stream that its reader has not taken yet (2 MiB). */
export const LINK_WINDOW_BYTES = 2 << 20;

/** Taken bytes that a receiver grants again at once (512 KiB); fewer wait for more. */
export const LINK_CREDIT_STEP_BYTES = 512 << 10;

/** The highest stream id. */
export const MAX_STREAM_ID = 0xffff_fffe;

/** The id a sender uses after `id`: ids run from 1 to {@link MAX_STREAM_ID} and wrap to 1. */
export function nextStreamId(id: number): number {
  return id >= MAX_STREAM_ID ? 1 : id + 1;
}

/** Why a frame with these fields is none; `undefined` for a good one. */
function problemOf(kind: number, stream: number, length: number): string | undefined {
  const most = MOST_BYTES[kind];
  if (most === undefined) return `Frame of the unknown kind ${kind}`;
  const id =
    kind === LINK_MESSAGE || kind === LINK_CLOSE ? stream === 0 : stream >= 1 && stream <= MAX_STREAM_ID;
  if (!id) return `Frame of kind ${kind} with stream id ${stream}`;
  const least = most === 0 || kind === LINK_ABORT ? 0 : 1;
  if (length < least || length > most) return `Frame of kind ${kind} with length ${length}`;
  return undefined;
}

const MOST_BYTES: Readonly<Record<number, number>> = {
  [LINK_MESSAGE]: MAX_LINK_MESSAGE_BYTES,
  [LINK_DATA]: MAX_LINK_DATA_BYTES,
  [LINK_END]: 0,
  [LINK_ABORT]: MAX_ABORT_REASON,
  [LINK_CREDIT]: LINK_WINDOW_BYTES,
  [LINK_CLOSE]: 0,
};

/** Makes the headers of one direction, in the order in which the frames are written. */
export class LinkFrameEncoder {
  #sequence = 0;

  /**
   * The next header; `length` is the granted number of bytes for {@link LINK_CREDIT} and the reason for {@link LINK_ABORT}. Throws for fields outside
   * the format: a bug of the sender, never input from a peer.
   */
  header(kind: number, stream: number, length: number): Uint8Array {
    const problem = problemOf(kind, stream, length);
    if (problem !== undefined) throw new RangeError(problem);
    const header = new Uint8Array(LINK_FRAME_HEADER_BYTES);
    const view = new DataView(header.buffer);
    view.setUint8(0, LINK_FRAME_MARK);
    view.setUint8(1, kind);
    view.setUint16(2, this.#sequence);
    view.setUint32(4, stream);
    view.setUint32(8, length);
    this.#sequence = nextSequence(this.#sequence);
    return header;
  }
}

function nextSequence(sequence: number): number {
  return (sequence + 1) & 0xffff;
}

/** What a {@link LinkFrameDecoder} reports. Payloads are views of the pushed chunk. */
export interface LinkFrameSink {
  /** The next bytes of a message; `last` with those that complete it. */
  message(bytes: Uint8Array, last: boolean): void;
  data(stream: number, bytes: Uint8Array): void;
  end(stream: number): void;
  /** `reason` is 0 when the sender does not say why. */
  abort(stream: number, reason: number): void;
  credit(stream: number, bytes: number): void;
  /** The peer sends nothing more. Nothing follows. */
  close(): void;
  /** The bytes are not frames of a link. Reported once; nothing follows. */
  invalid(reason: string): void;
}

/** Reads the frames of one direction, however the chunks split them. */
export class LinkFrameDecoder {
  readonly #sink: LinkFrameSink;
  readonly #header = new Uint8Array(LINK_FRAME_HEADER_BYTES);
  #headerBytes = 0;
  #sequence = 0;
  /** The frame whose payload is being read; stream 0 is a message. */
  #frame: { readonly stream: number; remaining: number } | undefined;
  #ended = false;

  constructor(sink: LinkFrameSink) {
    this.#sink = sink;
  }

  push(chunk: Uint8Array): void {
    let offset = 0;
    while (offset < chunk.length && !this.#ended) {
      const frame = this.#frame;
      if (frame === undefined) {
        offset = this.#readHeader(chunk, offset);
        continue;
      }
      const bytes = chunk.subarray(offset, offset + frame.remaining);
      offset += bytes.length;
      frame.remaining -= bytes.length;
      const last = frame.remaining === 0;
      if (last) this.#frame = undefined;
      if (frame.stream === 0) this.#sink.message(bytes, last);
      else this.#sink.data(frame.stream, bytes);
    }
  }

  /** Reads (the rest of) a header from `offset`; returns the offset after what it read. */
  #readHeader(chunk: Uint8Array, offset: number): number {
    // Before the header is whole: what somebody prints may be shorter than one.
    if (this.#headerBytes === 0 && chunk[offset] !== LINK_FRAME_MARK) {
      this.#fail("Bytes that are no frame of the link");
      return offset;
    }
    const part = chunk.subarray(offset, offset + LINK_FRAME_HEADER_BYTES - this.#headerBytes);
    this.#header.set(part, this.#headerBytes);
    this.#headerBytes += part.length;
    if (this.#headerBytes === LINK_FRAME_HEADER_BYTES) {
      this.#headerBytes = 0;
      const view = new DataView(this.#header.buffer);
      this.#begin(view.getUint8(1), view.getUint16(2), view.getUint32(4), view.getUint32(8));
    }
    return offset + part.length;
  }

  #begin(kind: number, sequence: number, stream: number, length: number): void {
    const problem =
      sequence === this.#sequence
        ? problemOf(kind, stream, length)
        : `Frame ${sequence} where frame ${this.#sequence} was to come`;
    if (problem !== undefined) {
      this.#fail(problem);
      return;
    }
    this.#sequence = nextSequence(sequence);
    if (kind === LINK_END) this.#sink.end(stream);
    else if (kind === LINK_ABORT) this.#sink.abort(stream, length);
    else if (kind === LINK_CREDIT) this.#sink.credit(stream, length);
    else if (kind === LINK_CLOSE) {
      this.#ended = true;
      this.#sink.close();
    } else this.#frame = { stream, remaining: length };
  }

  #fail(reason: string): void {
    this.#ended = true;
    this.#sink.invalid(reason);
  }
}
