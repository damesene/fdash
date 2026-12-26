/** A reader of the bytes of an answer; that of a DOM `ReadableStream` is one. */
interface BytesReader {
  read(): Promise<{ readonly done: boolean; readonly value?: unknown }>;
  cancel(): Promise<void>;
}

/** Bytes to text, part by part; a DOM `TextDecoder` is one. */
interface Decoder {
  decode(bytes?: never, options?: { readonly stream?: boolean }): string;
}

/**
 * The JSON values of an answer with one on each line, as they come. An answer that was cut off ends with the last
 * whole line. Who stops early ends the answer. Throws a `SyntaxError` for a line that is not JSON.
 */
export async function* jsonLines(reader: BytesReader, decoder: Decoder): AsyncGenerator<unknown> {
  let rest = "";
  let ended = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (rest + decoder.decode(value as never, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line !== "") yield JSON.parse(line);
    }
    ended = true;
  } finally {
    if (!ended) await reader.cancel().catch(() => undefined);
  }
}
