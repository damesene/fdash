/**
 * The JSON values of an answer with one on each line, as they come. An answer that was cut off ends with the last whole
 * line, or throws what ended it; so does a line that is not JSON. Who stops early ends the answer.
 */
export async function* jsonLines(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  // The pieces of the line that is not whole yet.
  let begun = "";
  let ended = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const [first = "", ...lines] = decoder.decode(value, { stream: true }).split("\n");
      begun += first;
      for (const line of lines) {
        if (begun !== "") yield JSON.parse(begun);
        begun = line;
      }
    }
    ended = true;
  } finally {
    if (!ended) await reader.cancel().catch(() => undefined);
  }
}
