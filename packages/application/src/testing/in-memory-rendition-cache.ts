import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { CachedRendition, RenditionCache, RenditionInfo } from "../ports/rendition-cache.ts";
import type { ByteSource } from "../ports/vfs-provider.ts";

/** A {@link RenditionCache} in memory, without a size limit; `reads` counts byte reads by key. */
export class InMemoryRenditionCache implements RenditionCache {
  readonly entries = new Map<string, CachedRendition>();
  readonly #bytes = new Map<string, Uint8Array>();
  readonly reads = new Map<string, number>();

  async lookup(keys: readonly string[]): Promise<ReadonlyMap<string, CachedRendition>> {
    const found = new Map<string, CachedRendition>();
    for (const key of keys) {
      const entry = this.entries.get(key);
      if (entry !== undefined) found.set(key, entry);
    }
    return found;
  }

  async read(
    key: string,
  ): Promise<Result<{ readonly info: RenditionInfo; readonly bytes: ByteSource }, DomainError>> {
    const entry = this.entries.get(key);
    const bytes = this.#bytes.get(key);
    if (entry?.kind !== "ready" || bytes === undefined) return err(domainError("NOT_FOUND", "Not cached"));
    this.reads.set(key, (this.reads.get(key) ?? 0) + 1);
    const { kind: _kind, bytes: _size, ...info } = entry;
    return ok({
      info,
      bytes: (async function* () {
        yield bytes;
      })(),
    });
  }

  async store(key: string, info: RenditionInfo, bytes: Uint8Array): Promise<Result<void, DomainError>> {
    this.entries.set(key, { kind: "ready", bytes: bytes.length, ...info });
    this.#bytes.set(key, bytes);
    return ok(undefined);
  }

  async storeFailure(key: string, reason: string): Promise<void> {
    this.entries.set(key, { kind: "failed", reason });
  }
}
