import { thumbHashToApproximateAspectRatio, thumbHashToDataURL } from "thumbhash";
import type { Size } from "./zoom.ts";

/** A placeholder as fdash hands it over (`format` names it; `thumbhash` is a ThumbHash in base64). */
export interface Placeholder {
  readonly format: string;
  readonly value: string;
}

/** A decoded placeholder: a tiny image to draw blurred, and the picture's shape it tells. */
export interface DecodedPlaceholder {
  readonly src: string;
  /** Width over height. */
  readonly aspectRatio: number;
}

/**
 * Decodes a ThumbHash (ADR-0034) into a tiny PNG data URL, drawn blurred in the picture's place
 * at once while the image loads; `undefined` for another format or a value that does not decode.
 */
export function decodePlaceholder(placeholder: Placeholder | undefined): DecodedPlaceholder | undefined {
  if (placeholder?.format !== "thumbhash") return undefined;
  try {
    const hash = Uint8Array.from(atob(placeholder.value), (char) => char.charCodeAt(0));
    const aspectRatio = thumbHashToApproximateAspectRatio(hash);
    if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return undefined;
    return { src: thumbHashToDataURL(hash), aspectRatio };
  } catch {
    return undefined;
  }
}

/**
 * A size of the placeholder's shape to lay the picture out by, before the image's own size is
 * known: as large as the stage allows, so fitting draws it filling the stage the way the image will.
 */
export function placeholderSize(aspectRatio: number, stage: Size): Size {
  const width = Math.max(1, stage.width);
  const height = Math.max(1, stage.height);
  return width / height > aspectRatio
    ? { width: height * aspectRatio, height }
    : { width, height: width / aspectRatio };
}
