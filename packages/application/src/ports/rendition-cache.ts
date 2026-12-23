import type { DomainError, PixelSize, RenditionFormat, Result } from "@fdash-app/domain";
import type { ByteSource } from "./vfs-provider.ts";

/** What a rendition is, without its bytes (ADR-0034). */
export interface RenditionInfo {
  readonly format: RenditionFormat;
  readonly width: number;
  readonly height: number;
  /**
   * The source image's own size, when the plugin reported it: viewers zoom by it and load the
   * original only when it is larger than the rendition (ADR-0034, viewer use).
   */
  readonly sourceSize?: PixelSize;
  /** A placeholder the plugin computed from the small image (`thumbhash`, base64). */
  readonly placeholder?: { readonly format: string; readonly value: string };
}

/** A cached entry: a rendition with its size in bytes, or a remembered failure. */
export type CachedRendition =
  | ({ readonly kind: "ready"; readonly bytes: number } & RenditionInfo)
  | { readonly kind: "failed"; readonly reason: string };

/**
 * The core's cache of renditions (ADR-0034): bytes on disk under the configuration folder
 * (`<config>/cache/renditions`), never in the user's folders, with a size limit and
 * least-recently-used eviction, and placeholders and failures in an index beside them. Keys are
 * opaque texts the application builds from the file's identity (path, size, modification time),
 * the plugin and its version, the size bucket and the format, so a changed file or plugin simply
 * gets new entries; old ones age out.
 *
 * Promises:
 * - Only the server process opens it (one writer, principle 5).
 * - `store` keeps the total of rendition bytes at or below the limit, evicting the entries used
 *   longest ago; an entry larger than the limit is not stored.
 * - A failure the cache itself has (a full disk) never fails a caller: `store` reports it and the
 *   rendition is still served; `lookup` answers what it can read.
 */
export interface RenditionCache {
  /** Entries for these keys, the ones it has; does not count as a use. */
  lookup(keys: readonly string[]): Promise<ReadonlyMap<string, CachedRendition>>;
  /** The bytes of a ready entry, marking it used; `NOT_FOUND` when it is not (any more) cached. */
  read(
    key: string,
  ): Promise<Result<{ readonly info: RenditionInfo; readonly bytes: ByteSource }, DomainError>>;
  store(key: string, info: RenditionInfo, bytes: Uint8Array): Promise<Result<void, DomainError>>;
  /** Remembers that the plugin could not make this rendition (ADR-0034, failures are cached). */
  storeFailure(key: string, reason: string): Promise<void>;
}
