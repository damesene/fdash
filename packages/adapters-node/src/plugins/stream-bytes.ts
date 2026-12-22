import {
  type ByteSource,
  ByteSourceError,
  type IncomingBinaryStream,
  type OutgoingBinaryStream,
} from "@fdash-app/application";
import { domainError } from "@fdash-app/domain";

/**
 * Copies bytes into a stream toward a plugin process with backpressure (a `files.read` or
 * `source.read` result). A failure or an abort ends the stream as failed, so the plugin's read
 * fails instead of seeing a short file.
 */
export async function pumpToStream(
  source: ByteSource,
  stream: OutgoingBinaryStream,
  aborted: () => boolean,
): Promise<void> {
  try {
    for await (const chunk of source) {
      if (aborted()) {
        stream.abort();
        return;
      }
      await stream.write(chunk);
    }
    await stream.end();
  } catch {
    stream.abort();
  }
}

/**
 * The bytes a plugin process writes into a stream (a `vfs.read` result) as a `ByteSource`. The
 * plugin aborting the stream, or its process ending, fails the read with `PLUGIN_ERROR`; a
 * consumer that stops early cancels the rest.
 */
export function streamBytes(stream: IncomingBinaryStream, pluginId: string): ByteSource {
  return {
    async *[Symbol.asyncIterator]() {
      let finished = false;
      try {
        for await (const chunk of stream) yield chunk;
        finished = true;
      } catch (error) {
        finished = true;
        throw new ByteSourceError(
          domainError("PLUGIN_ERROR", "The plugin failed while reading the file", {
            pluginId,
            reason: error instanceof Error ? error.message : String(error),
          }),
        );
      } finally {
        if (!finished) stream.cancel();
      }
    },
  };
}
