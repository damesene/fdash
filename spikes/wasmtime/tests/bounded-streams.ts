/** What a stream of this host holds before its writer waits. */
const HELD = 256 << 10;

interface Stream {
  readonly chunks: Uint8Array[];
  held: number;
  state: "open" | "finished" | "aborted";
  readonly wake: Set<() => void>;
}

/** Streams whose writers wait for their readers, as on the link. */
export function boundedStreams() {
  const streams = new Map<number, Stream>();
  let last = 0;
  const of = (id: number) => streams.get(id) ?? fail(`unknown stream ${id}`);
  const changed = (stream: Stream) => {
    for (const wake of stream.wake) wake();
    stream.wake.clear();
  };
  const change = (stream: Stream) => new Promise<void>((resolve) => stream.wake.add(resolve));
  return {
    open: async () => {
      last += 1;
      streams.set(last, { chunks: [], held: 0, state: "open", wake: new Set() });
      return last;
    },
    read: async (id: number) => {
      const stream = of(id);
      while (stream.chunks.length === 0 && stream.state === "open") await change(stream);
      if (stream.state === "aborted") throw new Error("aborted");
      const chunk = stream.chunks.shift() ?? new Uint8Array();
      stream.held -= chunk.length;
      changed(stream);
      return chunk;
    },
    write: async (id: number, chunk: Uint8Array) => {
      const stream = of(id);
      while (stream.held >= HELD) await change(stream);
      stream.chunks.push(chunk.slice());
      stream.held += chunk.length;
      changed(stream);
    },
    finish: async (id: number) => end(id, "finished"),
    abort: (id: number) => end(id, "aborted"),
    cancel: () => undefined,
  };
  function end(id: number, state: "finished" | "aborted") {
    const stream = of(id);
    stream.state = state;
    changed(stream);
  }
}

export function fail(message: string): never {
  throw new Error(message);
}
