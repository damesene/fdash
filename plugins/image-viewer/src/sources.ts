import { fitScale, type Size } from "./zoom.ts";

/**
 * Which image the viewer draws (pure, so it is tested without a page; ADR-0034, viewer use): a
 * rendition sized to the stage first, the original only when it is needed or costs no more.
 */

/** File name endings the browser itself draws (the manifest's `extensions`). */
const BROWSER_EXTENSIONS = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".bmp", ".svg", ".ico"];

/**
 * Bytes per pixel of a screen-sized rendition: WebP at quality 80 of a photo takes about one to
 * two bits per pixel (the codec spike: 627 KiB for 2048 x 1536), so a quarter byte is its upper end.
 */
const RENDITION_BYTES_PER_PIXEL = 0.25;
/** The share of a square a rendition of the bucket's long edge covers (a 4:3 photo). */
const RENDITION_AREA_SHARE = 0.75;

/** Whether the browser draws a file of this name itself; other formats only through renditions. */
export function browserShows(name: string): boolean {
  const lower = name.toLowerCase();
  return BROWSER_EXTENSIONS.some((extension) => lower.length > extension.length && lower.endsWith(extension));
}

/**
 * The longest edge, in device pixels, the picture is drawn at when fitted: the fitted size of the
 * source when its size is known, else the stage's longer edge (the most a fitted picture covers).
 * fdash rounds it up to the rendition sizes it makes.
 */
export function fittedEdge(stage: Size, devicePixelRatio: number, source: Size | undefined): number {
  const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1;
  const css =
    source === undefined
      ? Math.max(stage.width, stage.height)
      : Math.max(source.width, source.height) * fitScale(source, stage);
  return Math.max(1, Math.ceil(css * ratio));
}

/**
 * The size of a rendition's file, roughly: an original no larger than this costs no more to load
 * than the rendition, so it is loaded at once and sharp at every zoom.
 */
export function renditionBytes(edge: number): number {
  return Math.round(edge * edge * RENDITION_AREA_SHARE * RENDITION_BYTES_PER_PIXEL);
}

/** What the viewer knows of an image before drawing it. */
export interface ImageFacts {
  readonly name: string;
  /** The file's size in bytes, when the listing gave it. */
  readonly bytes: number | undefined;
  /** The rendition fdash offers: its URL and size bucket; absent when it offers none. */
  readonly rendition: { readonly url: string; readonly edge: number } | undefined;
  /** The source image's own size, when fdash knows it. */
  readonly pixelSize: Size | undefined;
}

/**
 * What to load first. A format the browser cannot draw: the rendition, always. No rendition:
 * the original. The original at once when it is not larger than the rendition would be: by its
 * pixel size when known (a rendition is never enlarged), else when its file is no larger than a
 * rendition's ({@link renditionBytes}). Otherwise the rendition.
 */
export function firstSource(facts: ImageFacts): "rendition" | "original" {
  const { rendition, pixelSize, bytes } = facts;
  if (rendition === undefined) return "original";
  if (!browserShows(facts.name)) return "rendition";
  if (pixelSize !== undefined) {
    return Math.max(pixelSize.width, pixelSize.height) <= rendition.edge ? "original" : "rendition";
  }
  return bytes !== undefined && bytes <= renditionBytes(rendition.edge) ? "original" : "rendition";
}

/**
 * Whether the picture drawn at `scale` (of the source's size) needs more pixels than the rendition
 * has: its drawn long edge in device pixels exceeds the rendition's. With the source's size
 * unknown, any zoom past fitting does (the rendition is smaller than the source by all we know).
 */
export function needsOriginal(options: {
  readonly scale: number;
  readonly fitted: boolean;
  readonly devicePixelRatio: number;
  readonly source: Size | undefined;
  readonly rendition: Size;
}): boolean {
  const { source, rendition } = options;
  if (source === undefined) return !options.fitted;
  const ratio = options.devicePixelRatio > 0 ? options.devicePixelRatio : 1;
  const drawn = Math.max(source.width, source.height) * options.scale * ratio;
  // Half a pixel of slack: rounding in the rendition's size never loads the original.
  return drawn > Math.max(rendition.width, rendition.height) + 0.5;
}

/**
 * The source's size once a rendition decoded: what fdash said, else the rendition's own size when
 * it is smaller than its bucket (a rendition is never enlarged, so it is the whole image).
 */
export function sourceAfterRendition(known: Size | undefined, decoded: Size, edge: number): Size | undefined {
  if (known !== undefined) return known;
  return Math.max(decoded.width, decoded.height) < edge ? decoded : undefined;
}
