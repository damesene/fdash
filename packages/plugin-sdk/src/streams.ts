import type { PluginModule } from "@fdash-app/contracts";

type Host = Parameters<PluginModule["create"]>[0];

/** Chunks read from the host per `bytes.read` call. */
const READ_CHUNK = 1 << 20;

/**
 * Writes bytes into an outgoing stream (a `vfs.read` result, an operation output) and ends it; a
 * failure of the data ends the stream as failed, so fdash never takes a short file for a whole one,
 * and is thrown again.
 */
export async function pumpOut(host: Host, stream: number, data: AsyncIterable<Uint8Array>): Promise<void> {
  try {
    for await (const chunk of data) await host.bytes.write(stream, chunk);
    await host.bytes.finish(stream);
  } catch (error) {
    host.bytes.abort(stream);
    throw error;
  }
}

/** An incoming stream (`files.read`) as chunks; a consumer that stops early cancels the rest. */
export async function* readIn(host: Host, stream: number): AsyncIterable<Uint8Array> {
  let finished = false;
  try {
    for (;;) {
      const chunk = await host.bytes.read(stream, READ_CHUNK);
      if (chunk.length === 0) break;
      yield chunk;
    }
    finished = true;
  } finally {
    if (!finished) host.bytes.cancel(stream);
  }
}
