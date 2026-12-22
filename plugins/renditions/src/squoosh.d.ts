import type { ImageFormat } from "./image-header.ts";
import type { Pixels } from "./pixels.ts";

/** The Squoosh codecs behind plain pixel buffers (`squoosh.js`). */
export interface SquooshCodecs {
  decode(format: ImageFormat, bytes: Uint8Array): Promise<Pixels>;
  resize(pixels: Pixels, width: number, height: number): Promise<Pixels>;
  encodeWebp(pixels: Pixels, quality: number): Promise<Uint8Array>;
}

export declare function loadSquoosh(): Promise<SquooshCodecs>;
