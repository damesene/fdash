import { pluginError } from "../plugin-error.ts";
import { concatBytes } from "../utf8.ts";

interface Outgoing {
  readonly chunks: Uint8Array[];
  ended: boolean;
  readonly done: Promise<Uint8Array>;
  finish(): void;
  abort(): void;
}

/**
 * The binary streams of a fake host (WIT `bytes`, ADR-0014): streams toward the plugin (file
 * content, a source range, an HTTP body) handed out in chunks of at most `chunkSize` bytes, and
 * streams the plugin opens and writes (a `vfs.read` result, an operation output), collected until
 * they end.
 */
export class FakeStreams {
  readonly #chunkSize: number;
  readonly #incoming = new Map<number, { data: Uint8Array; offset: number }>();
  readonly #outgoing = new Map<number, Outgoing>();
  #next = 1;

  constructor(chunkSize: number) {
    this.#chunkSize = chunkSize;
  }

  /** A new stream toward the plugin with `data`; answers its id. */
  incoming(data: Uint8Array): number {
    const id = this.#take();
    this.#incoming.set(id, { data, offset: 0 });
    return id;
  }

  read(stream: number, maxBytes: number): Uint8Array {
    const state = this.#incoming.get(stream);
    if (state === undefined) throw pluginError("invalidInput", `Stream ${stream} is not open for reading`);
    const end = Math.min(state.data.length, state.offset + Math.min(maxBytes, this.#chunkSize));
    const chunk = state.data.slice(state.offset, end);
    state.offset = end;
    if (chunk.length === 0) this.#incoming.delete(stream);
    return chunk;
  }

  cancel(stream: number): void {
    this.#incoming.delete(stream);
  }

  /** A new stream the plugin writes; answers its id. */
  open(): number {
    const id = this.#take();
    const chunks: Uint8Array[] = [];
    let finish = (): void => undefined;
    let abort = (): void => undefined;
    const done = new Promise<Uint8Array>((resolve, reject) => {
      finish = () => resolve(concatBytes(chunks));
      abort = () => reject(pluginError("ioError", `Stream ${id} was aborted by the plugin`));
    });
    // A stream nobody collects must not report an unhandled rejection.
    done.catch(() => undefined);
    this.#outgoing.set(id, { chunks, ended: false, done, finish, abort });
    return id;
  }

  write(stream: number, data: Uint8Array): void {
    this.#writable(stream).chunks.push(data.slice());
  }

  finish(stream: number): void {
    const state = this.#writable(stream);
    state.ended = true;
    state.finish();
  }

  abort(stream: number): void {
    const state = this.#outgoing.get(stream);
    if (state === undefined || state.ended) return;
    state.ended = true;
    state.abort();
  }

  /**
   * The bytes of a stream the plugin writes, once it has ended (also when it ended already);
   * rejects when the plugin aborted it.
   */
  collect(stream: number): Promise<Uint8Array> {
    const state = this.#outgoing.get(stream);
    if (state === undefined)
      throw pluginError("invalidInput", `Stream ${stream} is not a stream the plugin opened`);
    return state.done;
  }

  #writable(stream: number): Outgoing {
    const state = this.#outgoing.get(stream);
    if (state === undefined || state.ended) {
      throw pluginError("invalidInput", `Stream ${stream} is not open for writing`);
    }
    return state;
  }

  #take(): number {
    const id = this.#next;
    this.#next += 1;
    return id;
  }
}
