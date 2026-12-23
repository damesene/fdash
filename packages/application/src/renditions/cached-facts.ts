import type { PixelSize } from "@fdash-app/domain";
import type { CachedRendition } from "../ports/rendition-cache.ts";

/** What the rendition cache tells of a file beyond one size bucket (ADR-0034, viewer use). */
export interface CachedFacts {
  /** A placeholder of any cached size: a ThumbHash looks the same whatever size it came from. */
  readonly placeholder?: { readonly format: string; readonly value: string };
  /** The source image's own size in pixels, when a cached rendition tells it. */
  readonly pixelSize?: PixelSize;
}

/** A file's cache entry at one size bucket (`edge`), if it has one. */
export interface BucketEntry {
  readonly edge: number;
  readonly entry: CachedRendition | undefined;
}

/**
 * The placeholder and source size of a file from its cached renditions at any bucket, the asked
 * bucket's first: so a viewer asking for a screen-sized rendition gets at once the placeholder
 * the list's thumbnail brought. The source size is what the plugin reported, else the size of a
 * rendition smaller than its bucket (a rendition is never enlarged, so it is the source's own).
 */
export function cachedFacts(entries: readonly BucketEntry[]): CachedFacts {
  let placeholder: CachedFacts["placeholder"];
  let pixelSize: PixelSize | undefined;
  for (const { edge, entry } of entries) {
    if (entry?.kind !== "ready") continue;
    placeholder ??= entry.placeholder;
    pixelSize ??=
      entry.sourceSize ??
      (Math.max(entry.width, entry.height) < edge ? { width: entry.width, height: entry.height } : undefined);
  }
  return {
    ...(placeholder === undefined ? {} : { placeholder: { ...placeholder } }),
    ...(pixelSize === undefined ? {} : { pixelSize: { width: pixelSize.width, height: pixelSize.height } }),
  };
}
