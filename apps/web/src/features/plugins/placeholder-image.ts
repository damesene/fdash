import type { PlaceholderDto } from "@fdash-app/contracts";
import { thumbHashToDataURL } from "thumbhash";

/** Decoded placeholders by value: the same file's hint is drawn often, decoding takes a moment. */
const decoded = new Map<string, string | undefined>();
const MAX_DECODED = 2_000;

/**
 * A placeholder as a tiny image URL (ADR-0034): a ThumbHash decoded in the browser; `undefined`
 * for a format this fdash does not know or a value it cannot read (the type icon shows then).
 */
export function placeholderImage(placeholder: PlaceholderDto | undefined): string | undefined {
  if (placeholder?.format !== "thumbhash") return undefined;
  if (decoded.has(placeholder.value)) return decoded.get(placeholder.value);
  let image: string | undefined;
  try {
    image = thumbHashToDataURL(Uint8Array.from(atob(placeholder.value), (char) => char.charCodeAt(0)));
  } catch {
    // Not base64, or not a ThumbHash: no placeholder.
    image = undefined;
  }
  if (decoded.size >= MAX_DECODED) decoded.clear();
  decoded.set(placeholder.value, image);
  return image;
}
