/**
 * How large the image is drawn (pure, so it is tested without a page): fitted to the stage (never
 * enlarged past its own size) or at a chosen scale, stepped through common zoom levels.
 */

/** Zoom levels the buttons and keys step through (1 is the image's own size). */
const ZOOM_STEPS = [0.05, 0.1, 0.25, 1 / 3, 0.5, 2 / 3, 1, 1.5, 2, 3, 4, 6, 8, 12, 16] as const;

const MIN_SCALE = ZOOM_STEPS[0];
const MAX_SCALE = ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? 16;

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Fitted to the stage, or a fixed scale. */
export type Zoom = { readonly kind: "fit" } | { readonly kind: "scale"; readonly scale: number };

export const FIT: Zoom = { kind: "fit" };

/** The scale that shows the whole image in the stage; at most 1, so small images stay sharp. */
export function fitScale(image: Size, stage: Size): number {
  if (image.width <= 0 || image.height <= 0 || stage.width <= 0 || stage.height <= 0) return 1;
  return Math.min(1, stage.width / image.width, stage.height / image.height);
}

/** The scale a zoom draws at. */
export function scaleOf(zoom: Zoom, image: Size, stage: Size): number {
  return zoom.kind === "fit" ? fitScale(image, stage) : zoom.scale;
}

/** The next zoom level above (`in`) or below (`out`) the scale shown now. */
export function stepZoom(current: number, direction: "in" | "out"): Zoom {
  const epsilon = 1e-6;
  const next =
    direction === "in"
      ? ZOOM_STEPS.find((step) => step > current + epsilon)
      : [...ZOOM_STEPS].reverse().find((step) => step < current - epsilon);
  return { kind: "scale", scale: next ?? (direction === "in" ? MAX_SCALE : MIN_SCALE) };
}

/** A scale from a pinch, kept within the zoom levels' range. */
export function pinchZoom(start: number, ratio: number): Zoom {
  return { kind: "scale", scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, start * ratio)) };
}

/** The scale as people read it: `45 %`. */
export function percent(scale: number): string {
  return `${String(Math.round(scale * 100))} %`;
}
