import type { Pixels } from "./pixels.ts";

/** An encoded rendition and a tiny copy of it for the ThumbHash. */
export interface Rendered {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** At most 100 pixels on the longer edge, RGBA, for `rgbaToThumbHash`. */
  readonly small: Pixels;
}

/**
 * Decodes, turns upright, resizes and encodes one image (WebP, quality 80, resized in gamma
 * space). Two implementations behind it: libvips (`wasm-vips`, needs worker threads) and the
 * Squoosh codecs (`@jsquash/*`, single-threaded fallback), ADR-0034.
 */
export interface ImageCodec {
  readonly name: "wasm-vips" | "jsquash";
  /**
   * `orientation` is the photo's EXIF orientation. `embedded`: the input is the photo's EXIF
   * thumbnail, which carries no orientation of its own, so the codec must apply it; otherwise a
   * codec that reads EXIF itself (libvips) may rely on that.
   */
  render(
    input: Uint8Array,
    request: { readonly maxEdge: number; readonly orientation: number; readonly embedded: boolean },
  ): Promise<Rendered>;
}

/** WebP quality of every rendition. */
export const WEBP_QUALITY = 80;
/** Longest edge of the image a ThumbHash is computed from (the format's limit). */
export const HASH_EDGE = 100;
