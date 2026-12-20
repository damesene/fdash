import type {
  IncomingBinaryStream,
  MessageTransport,
  OutgoingBinaryStream,
} from "../ports/message-transport.ts";

/**
 * Two linked in-memory {@link MessageTransport}s. Messages are delivered asynchronously after a
 * JSON round trip, so a test fails when it sends something that is not plain JSON. Binary chunks
 * are copied.
 */
export function createTransportPair(): readonly [InMemoryTransport, InMemoryTransport] {
  const a = new InMemoryTransport();
  const b = new InMemoryTransport();
  a.link(b);
  b.link(a);
  return [a, b];
}

export class InMemoryTransport implements MessageTransport {
  #peer: InMemoryTransport | undefined;
  #connected = true;
  readonly #messageListeners: ((message: unknown) => void)[] = [];
  readonly #disconnectListeners: (() => void)[] = [];
  readonly #streamListeners: ((stream: IncomingBinaryStream) => void)[] = [];
  readonly #incoming = new Map<number, MemoryStream>();
  #nextId = 1;

  /** @internal Used by {@link createTransportPair}. */
  link(peer: InMemoryTransport): void {
    this.#peer = peer;
  }

  get connected(): boolean {
    return this.#connected;
  }

  send(message: unknown): boolean {
    const peer = this.#peer;
    if (!this.#connected || peer === undefined) {
      return false;
    }
    const text = JSON.stringify(message);
    if (text === undefined) {
      throw new Error("Only JSON values can be sent");
    }
    later(() => peer.#deliver(JSON.parse(text)));
    return true;
  }

  onMessage(listener: (message: unknown) => void): void {
    this.#messageListeners.push(listener);
  }

  onConnect(listener: () => void): void {
    if (this.#connected) later(listener);
  }

  onDisconnect(listener: () => void): void {
    if (!this.#connected) {
      later(listener);
      return;
    }
    this.#disconnectListeners.push(listener);
  }

  openStream(): OutgoingBinaryStream {
    const id = this.#nextId++;
    const target = (): MemoryStream => {
      const peer = this.#peer;
      if (!this.#connected || peer === undefined) throw new Error("Transport disconnected");
      return peer.#stream(id);
    };
    return {
      id,
      write: async (chunk) => {
        target().push(chunk.slice());
      },
      end: async () => {
        target().finish();
      },
      abort: () => {
        if (this.#connected) target().finish(new Error("Stream aborted by sender"));
      },
    };
  }

  onStream(listener: (stream: IncomingBinaryStream) => void): void {
    this.#streamListeners.push(listener);
  }

  close(): void {
    this.#drop();
    const peer = this.#peer;
    if (peer !== undefined) peer.#drop();
  }

  #deliver(message: unknown): void {
    if (!this.#connected) return;
    for (const listener of this.#messageListeners) listener(message);
  }

  #stream(id: number): MemoryStream {
    let stream = this.#incoming.get(id);
    if (stream === undefined) {
      stream = new MemoryStream(id);
      this.#incoming.set(id, stream);
      for (const listener of this.#streamListeners) listener(stream);
    }
    return stream;
  }

  #drop(): void {
    if (!this.#connected) return;
    this.#connected = false;
    for (const stream of this.#incoming.values()) stream.finish(new Error("Transport disconnected"));
    for (const listener of this.#disconnectListeners.splice(0)) listener();
  }
}

class MemoryStream implements IncomingBinaryStream {
  readonly id: number;
  readonly #chunks: Uint8Array[] = [];
  #end: { error?: Error } | undefined;
  #cancelled = false;
  #wake: (() => void) | undefined;

  constructor(id: number) {
    this.id = id;
  }

  push(chunk: Uint8Array): void {
    if (this.#cancelled || this.#end !== undefined) return;
    this.#chunks.push(chunk);
    this.#signal();
  }

  finish(error?: Error): void {
    if (this.#end !== undefined) return;
    this.#end = error === undefined ? {} : { error };
    this.#signal();
  }

  cancel(): void {
    this.#cancelled = true;
    this.#chunks.length = 0;
    this.finish();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    for (;;) {
      const chunk = this.#chunks.shift();
      if (chunk !== undefined) {
        yield chunk;
        continue;
      }
      if (this.#end !== undefined) {
        if (this.#end.error !== undefined && !this.#cancelled) throw this.#end.error;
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

function later(callback: () => void): void {
  void Promise.resolve().then(callback);
}
