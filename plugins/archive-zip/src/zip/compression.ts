import { ZipFormatError } from "./errors.ts";

/** The parts of the WHATWG streams API used here (the plugin runtime has no DOM types). */
interface ChunkReader {
  read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
  cancel(reason?: unknown): Promise<void>;
}

interface ChunkWriter {
  readonly ready: Promise<void>;
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}

interface TransformPair {
  readonly readable: { getReader(): ChunkReader };
  readonly writable: { getWriter(): ChunkWriter };
}

type TransformConstructor = new (format: "deflate-raw") => TransformPair;

function lookup(name: "CompressionStream" | "DecompressionStream"): TransformConstructor {
  const found: unknown = Reflect.get(globalThis, name);
  if (typeof found !== "function")
    throw new Error(`This runtime lacks the Compression Streams API (${name} is missing)`);
  return found as TransformConstructor;
}

/** Inflates raw deflate data (zip method 8). Corrupt data fails with `ZipFormatError`. */
export function inflateRaw(input: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  return pipeThrough(new (lookup("DecompressionStream"))("deflate-raw"), input);
}

/** Compresses to raw deflate data (zip method 8). */
export function deflateRaw(input: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  return pipeThrough(new (lookup("CompressionStream"))("deflate-raw"), input);
}

/**
 * Feeds `input` into the transform while its output is read, so backpressure holds on both sides.
 * A consumer that stops early cancels the transform and waits for the pending input read to end.
 */
async function* pipeThrough(
  transform: TransformPair,
  input: AsyncIterable<Uint8Array>,
): AsyncGenerator<Uint8Array, void, undefined> {
  const writer = transform.writable.getWriter();
  const reader = transform.readable.getReader();
  let inputFailure: { error: unknown } | undefined;
  let finished = false;
  let stopped = false;
  const pump = feed(
    input,
    writer,
    () => stopped,
    (error) => {
      inputFailure = { error };
    },
  );
  try {
    for (;;) {
      let result: { done: boolean; value?: Uint8Array | undefined };
      try {
        result = await reader.read();
      } catch (error) {
        if (inputFailure !== undefined) throw inputFailure.error;
        throw new ZipFormatError("The entry is corrupt (invalid compressed data)", { cause: error });
      }
      if (result.done) break;
      if (result.value !== undefined && result.value.length > 0) yield result.value;
    }
    finished = true;
  } finally {
    // Told to the pump as well: a cancelled transform may go on accepting writes for a while, and
    // the whole input would be read for nothing (seen on Windows).
    stopped = !finished;
    if (!finished) await reader.cancel().catch(() => undefined);
    await pump;
  }
  if (inputFailure !== undefined) throw inputFailure.error;
}

/**
 * Writes every input chunk until the consumer has `stopped`; an input failure aborts the transform,
 * a transform failure stops the input.
 */
async function feed(
  input: AsyncIterable<Uint8Array>,
  writer: ChunkWriter,
  stopped: () => boolean,
  onInputFailure: (error: unknown) => void,
): Promise<void> {
  const iterator = input[Symbol.asyncIterator]();
  try {
    for (;;) {
      let next: IteratorResult<Uint8Array>;
      try {
        next = await iterator.next();
      } catch (error) {
        onInputFailure(error);
        await writer.abort(error).catch(() => undefined);
        return;
      }
      if (next.done === true) break;
      if (stopped()) break;
      await writer.ready;
      await writer.write(next.value);
    }
    if (stopped()) await iterator.return?.();
    else await writer.close();
  } catch {
    // The transform failed or was cancelled; the reading side reports why. Release the input.
    await iterator.return?.().catch(() => undefined);
  }
}
