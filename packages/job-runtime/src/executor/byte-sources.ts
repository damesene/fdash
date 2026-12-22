import { createHash } from "node:crypto";
import { type ByteSource, ByteSourceError, type CancellationSignal } from "@fdash-app/application";
import { type DomainError, domainError, ok, type Result } from "@fdash-app/domain";

/**
 * Passes a source through, counting bytes and stopping at the next chunk once cancelled (brief
 * 7.4: copy loops check the signal at every chunk).
 */
export async function* counted(
  source: ByteSource,
  signal: CancellationSignal,
  onBytes: (bytes: number) => void,
): ByteSource {
  for await (const chunk of source) {
    if (signal.aborted) throw new ByteSourceError(domainError("CANCELLED", "The job was cancelled"));
    onBytes(chunk.byteLength);
    yield chunk;
  }
}

export async function* single(content: Uint8Array): ByteSource {
  yield content;
}

/** SHA-256 of a whole source, for the optional checksum check of cross-device moves. */
export async function sha256(
  source: ByteSource,
  signal: CancellationSignal,
): Promise<Result<string, DomainError>> {
  const hash = createHash("sha256");
  try {
    for await (const chunk of source) {
      if (signal.aborted) return { ok: false, error: domainError("CANCELLED", "The job was cancelled") };
      hash.update(chunk);
    }
  } catch (error) {
    if (error instanceof ByteSourceError) return { ok: false, error: error.error };
    throw error;
  }
  return ok(hash.digest("hex"));
}
