import { ByteSourceError } from "@fdash-app/application";
import { type DomainError, err, ok, type Result } from "@fdash-app/domain";

/** A byte source whose first chunk was read: it opened and verified, so headers may be sent. */
export interface StartedSource extends AsyncIterable<Uint8Array> {
  /** Releases the source (its file handle) when the consumer stops early. */
  close(): void;
}

/**
 * Reads the first chunk of `source` before any header is set: the file is opened and verified
 * then, and a failure (replaced, gone) is still answered as a normal error (M1 recheck). The rest
 * streams after it; a failure later ends the body short.
 */
export async function startSource(
  source: AsyncIterable<Uint8Array>,
): Promise<Result<StartedSource, DomainError>> {
  const iterator = source[Symbol.asyncIterator]();
  let first: IteratorResult<Uint8Array>;
  try {
    first = await iterator.next();
  } catch (error) {
    if (error instanceof ByteSourceError) return err(error.error);
    throw error;
  }
  async function* all(): AsyncGenerator<Uint8Array> {
    if (first.done === true) return;
    yield first.value;
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) return;
      yield next.value;
    }
  }
  const chunks = all();
  return ok({
    [Symbol.asyncIterator]: () => chunks,
    // Closing can fail (the handle is already gone); that must never become an unhandled rejection.
    close: () => void iterator.return?.().catch(() => undefined),
  });
}
