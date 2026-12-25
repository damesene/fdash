/**
 * A connection to another process: JSON messages plus raw binary streams (brief 7.1, ADR-0014).
 * Both sides of every inter-process link use it (supervisor and worker, plugin manager and plugin
 * host), so a worker written in another language needs only a new adapter, for example over stdio.
 *
 * Promises:
 * - `send` carries plain JSON values only, as defined by the `@fdash-app/contracts` schemas: no
 *   Node-specific types, no handles or sockets, no `undefined` inside arrays. Adapters serialise
 *   with JSON.
 * - Large binary data (anything over about 1 MiB, typically file content) never travels in a
 *   message. It goes through a binary stream: raw bytes, no encoding, with backpressure. A message
 *   announces a stream by its id; the bytes follow on the stream.
 * - Events: `onConnect` fires once when messages can flow (immediately when already connected),
 *   `onDisconnect` once when the link is gone (after it, `send` returns false and open streams end
 *   with an error). The process-level `exit` event belongs to `ManagedProcess`.
 */
export interface MessageTransport {
  /** Sends one JSON message; false when the link is closed. */
  send(message: unknown): boolean;
  onMessage(listener: (message: unknown) => void): void;
  onConnect(listener: () => void): void;
  onDisconnect(listener: () => void): void;
  /** Opens an outgoing binary stream. Ids are unique per direction. */
  openStream(): OutgoingBinaryStream;
  /** Incoming binary streams; the receiver must consume or cancel each one. */
  onStream(listener: (stream: IncomingBinaryStream) => void): void;
  /** Closes the link; the other side sees a disconnect. */
  close(): void;
}

/** The sender ended a stream as failed. */
export class StreamAbortedError extends Error {
  /** Its number for why, 0 when it did not say; what it means is up to the two sides. */
  readonly reason: number;

  constructor(reason: number) {
    super("Stream aborted by sender");
    this.name = "StreamAbortedError";
    this.reason = reason;
  }
}

export interface OutgoingBinaryStream {
  readonly id: number;
  /** Resolves when more may be written (backpressure); rejects when the link is gone. */
  write(chunk: Uint8Array): Promise<void>;
  /** Ends the stream normally. */
  end(): Promise<void>;
  /** Ends the stream as failed; the receiver's iteration throws. */
  abort(): void;
}

export interface IncomingBinaryStream extends AsyncIterable<Uint8Array> {
  readonly id: number;
  /** Stops receiving; remaining bytes of this stream are dropped. */
  cancel(): void;
}
