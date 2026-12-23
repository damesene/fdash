import { defaultFittedEdge, isSmallStage, renditionPixelRatio } from "@fdash-app/plugin-sdk/web";
import type { Size } from "./zoom.ts";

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
 * A level of the settings "Image size on small screens" and "on large screens", stored by name
 * so the sizes behind it can change without changing anyone's setting.
 */
export type SizeLevel = "small" | "medium" | "large" | "auto";

/**
 * The one table from levels to rendition sizes (device pixels, fdash's buckets); `auto` is fdash's
 * own rule (`defaultFittedEdge`: the fitted picture, the pixel ratio at most 2, at most 1024 on a
 * phone-sized stage), the same fdash asks while the page loads.
 */
export const LEVEL_EDGES: Readonly<Record<Exclude<SizeLevel, "auto">, number>> = {
  small: 512,
  medium: 1024,
  large: 2048,
};

/** The viewer's size settings (manifest `contributes.settings`), defaults filled in. */
export interface SizeSettings {
  readonly small: SizeLevel;
  readonly large: SizeLevel;
}

/** The defaults: `auto` on every stage (owner 2026-12-23); the others are overrides. */
export const DEFAULT_SIZES: SizeSettings = { small: "auto", large: "auto" };

const isLevel = (value: unknown): value is SizeLevel =>
  value === "auto" || (typeof value === "string" && Object.hasOwn(LEVEL_EDGES, value));

/** The settings from the values fdash passes the page (absent or unknown values: the defaults). */
export function sizeSettings(values: Readonly<Record<string, unknown>> | undefined): SizeSettings {
  const small = values?.smallScreenSize;
  const large = values?.largeScreenSize;
  return {
    small: isLevel(small) ? small : DEFAULT_SIZES.small,
    large: isLevel(large) ? large : DEFAULT_SIZES.large,
  };
}

/**
 * The rendition size, in device pixels, of the fitted picture: the level set for the stage's kind
 * (small: its longer edge at most 1000 CSS pixels) through {@link LEVEL_EDGES}, or `auto`
 * (`defaultFittedEdge`; the stage's longer edge while the image's size is unknown). fdash rounds
 * it up to the rendition sizes it makes.
 */
export function fittedSize(
  settings: SizeSettings,
  stage: Size,
  devicePixelRatio: number,
  source: Size | undefined,
): number {
  const level = isSmallStage(stage) ? settings.small : settings.large;
  return level === "auto" ? defaultFittedEdge(stage, devicePixelRatio, source) : LEVEL_EDGES[level];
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
 * Whether the rendition answered before the source's size was known is the wrong bucket for the
 * `wanted` size: twice as large or more (sizes double, so a smaller one exists), or smaller than
 * wanted while the source is larger than it.
 */
export function askAgain(
  wanted: number,
  offer: {
    readonly url?: string | undefined;
    readonly edge?: number | undefined;
    readonly pixelSize?: Size | undefined;
  },
): boolean {
  if (offer.url === undefined || offer.edge === undefined) return false;
  if (wanted <= offer.edge / 2) return true;
  const source =
    offer.pixelSize === undefined ? Infinity : Math.max(offer.pixelSize.width, offer.pixelSize.height);
  return wanted > offer.edge && source > offer.edge;
}

/** The most a rendition may be asked at (the frame protocol's limit of `edge`). */
const MAX_ASKED_EDGE = 16_384;

/**
 * The rendition size, in device pixels, the picture needs as drawn now (ADR-0034, viewer use):
 * fitted, `fitted` (the settings' size, {@link fittedSize}); zoomed, its drawn long edge at the
 * rendition pixel ratio (at most 2). With the source's size unknown, a zoom past fitting needs the
 * largest there is.
 */
export function neededEdge(options: {
  readonly scale: number;
  readonly fitted: number | undefined;
  readonly devicePixelRatio: number;
  readonly source: Size | undefined;
}): number {
  const { source } = options;
  if (options.fitted !== undefined) return options.fitted;
  if (source === undefined) return MAX_ASKED_EDGE;
  const drawn =
    Math.max(source.width, source.height) * options.scale * renditionPixelRatio(options.devicePixelRatio);
  return Math.min(MAX_ASKED_EDGE, Math.max(1, Math.ceil(drawn)));
}

/**
 * What a picture drawn from a rendition loads as the zoom changes: Actual size (100 %) the
 * original at once; else, when the rendition has fewer pixels than {@link neededEdge}, a larger
 * rendition first (1024, then 2048: the caller asks fdash at the needed size and loads the
 * original only when fdash has none larger than the one shown); else nothing.
 */
export function upgradeFor(options: {
  readonly needed: number;
  readonly rendition: Size;
  readonly actual: boolean;
}): "keep" | "larger" | "original" {
  if (options.actual) return "original";
  // Half a pixel of slack: rounding in the rendition's size never loads another.
  const shown = Math.max(options.rendition.width, options.rendition.height);
  return options.needed > shown + 0.5 ? "larger" : "keep";
}

/**
 * The source's size once a rendition decoded: what fdash said, else the rendition's own size when
 * it is smaller than its bucket (a rendition is never enlarged, so it is the whole image).
 */
export function sourceAfterRendition(known: Size | undefined, decoded: Size, edge: number): Size | undefined {
  if (known !== undefined) return known;
  return Math.max(decoded.width, decoded.height) < edge ? decoded : undefined;
}
