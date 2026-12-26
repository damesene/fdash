/**
 * The size a viewer asks a rendition at (ADR-0034, viewer use), one rule for fdash's frame host
 * (its request while the page loads) and the image viewer page (its own requests): pure, so both
 * sides share it through contracts and the SDK.
 */

/** A width and a height (CSS or device pixels, as the caller says). */
export interface FitSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The most device pixels per CSS pixel a rendition is chosen for (owner 2026-12-23): a phone at
 * 2.625 gets the sharpness of 2, which the eye hardly tells apart, for about 60 % of the pixels.
 * Zoom past the shown rendition still steps to a larger one.
 */
export const MAX_RENDITION_PIXEL_RATIO = 2;

/**
 * A stage whose longer edge is at most this many CSS pixels is small (phone sized, owner
 * 2026-12-23): by default its fitted picture is asked at most {@link SMALL_STAGE_EDGE} long,
 * whatever the pixel ratio (what the image viewer's "Auto" means on a phone).
 */
export const SMALL_STAGE_CSS_EDGE = 1000;

/** The longest fitted rendition a small stage asks for by default: the 1024 bucket. */
export const SMALL_STAGE_EDGE = 1024;

/** Whether a stage (CSS pixels) is small: its longer edge at most {@link SMALL_STAGE_CSS_EDGE}. */
export function isSmallStage(stage: FitSize): boolean {
  return Math.max(stage.width, stage.height) <= SMALL_STAGE_CSS_EDGE;
}

/** The device pixel ratio a rendition is chosen for: the screen's, at most {@link MAX_RENDITION_PIXEL_RATIO}. */
export function renditionPixelRatio(devicePixelRatio: number): number {
  return devicePixelRatio > 0 ? Math.min(devicePixelRatio, MAX_RENDITION_PIXEL_RATIO) : 1;
}

/** The scale that shows the whole image in the stage; at most 1, so small images stay sharp. */
export function fitScale(image: FitSize, stage: FitSize): number {
  if (image.width <= 0 || image.height <= 0 || stage.width <= 0 || stage.height <= 0) return 1;
  return Math.min(1, stage.width / image.width, stage.height / image.height);
}

/**
 * The longest edge, in device pixels, an image is drawn at when fitted to `stage` (CSS pixels,
 * times the ratio of {@link renditionPixelRatio}): the fitted size of the source when its pixel
 * size is known, else the stage's longer edge (the most a fitted picture covers). fdash rounds it
 * up to the rendition sizes it makes. A 4:3 photo in a 1280 x 720 stage at ratio 1 is drawn
 * 960 x 720: 960, not 1280. This is "Match the screen".
 */
export function fittedEdge(stage: FitSize, devicePixelRatio: number, source: FitSize | undefined): number {
  const css =
    source === undefined
      ? Math.max(stage.width, stage.height)
      : Math.max(source.width, source.height) * fitScale(source, stage);
  return Math.max(1, Math.ceil(css * renditionPixelRatio(devicePixelRatio)));
}

/**
 * The default size of a viewer's fitted rendition: {@link fittedEdge}, at most
 * {@link SMALL_STAGE_EDGE} on a small stage. fdash asks it while a viewer page loads; the image
 * viewer's "Auto" does the same on a phone. Any photo on a 412 x 839 phone: 1024.
 */
export function defaultFittedEdge(
  stage: FitSize,
  devicePixelRatio: number,
  source: FitSize | undefined,
): number {
  const edge = fittedEdge(stage, devicePixelRatio, source);
  return isSmallStage(stage) ? Math.min(edge, SMALL_STAGE_EDGE) : edge;
}

/**
 * Whether a rendition fdash asked for the opened file while the page loaded answers the page's
 * first ask at `edge`: it has no URL (there is none at any size), its size covers the ask, or it
 * carries the source's pixel size, so fdash sized it to the source fitted in the frame, which the
 * page's stage lies within (the page asks before it knows that size, at its stage's longer edge).
 */
export function preloadedRenditionFits(
  rendition: {
    readonly url?: string | undefined;
    readonly edge?: number | undefined;
    readonly pixelSize?: FitSize | undefined;
  },
  edge: number,
): boolean {
  if (rendition.url === undefined) return true;
  return rendition.pixelSize !== undefined || (rendition.edge ?? 0) >= edge;
}
