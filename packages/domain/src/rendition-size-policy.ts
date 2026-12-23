/**
 * The sizes renditions are made in (ADR-0034, `RenditionSizePolicy`): the longer edge in pixels.
 * Phase 1 accepts only these buckets, the freedesktop thumbnail sizes plus a screen size; the wire
 * format, the cache key and the plugin call carry any size, so allowing more later changes only
 * this policy.
 */
export const RENDITION_BUCKETS = [128, 256, 512, 1024, 2048] as const;

export type RenditionBucket = (typeof RENDITION_BUCKETS)[number];

/** Raster formats a rendition may come in (never SVG: a rendition must be safe to show as an image). */
export const RENDITION_FORMATS = ["webp", "jpeg", "png"] as const;

export type RenditionFormat = (typeof RENDITION_FORMATS)[number];

/** An image's size in pixels (a rendition's, or the source image's own). */
export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** Limits of making one rendition: input size and the time one plugin call may take. */
export interface RenditionLimits {
  /** Files above this are not given to the plugin (a cached failure). */
  readonly maxInputBytes: number;
  /** One plugin call; a call that takes longer is cancelled and its process restarted. */
  readonly callTimeoutMs: number;
}

/** 64 MiB input, 15 s per call (12 MP to 2048 px takes about 1 to 3 s; slower CPUs get room). */
export const DEFAULT_RENDITION_LIMITS: RenditionLimits = {
  maxInputBytes: 64 * 1024 * 1024,
  callTimeoutMs: 15_000,
};

/** Whether `edge` is a size the policy makes renditions in. */
export function isRenditionBucket(edge: number): edge is RenditionBucket {
  return (RENDITION_BUCKETS as readonly number[]).includes(edge);
}

/**
 * The bucket for an image shown `edge` device pixels long (its display size times the device pixel
 * ratio): the smallest bucket at least that large, else the largest. The core picks it, so clients
 * need no copy of the table.
 */
export function renditionBucketFor(edge: number): RenditionBucket {
  const needed = Math.ceil(Math.max(1, edge));
  return RENDITION_BUCKETS.find((bucket) => bucket >= needed) ?? 2048;
}
