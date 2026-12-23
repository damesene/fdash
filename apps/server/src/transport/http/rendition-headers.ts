/** Content types of the formats a rendition comes in (ADR-0034). */
export const RENDITION_TYPES = { webp: "image/webp", jpeg: "image/jpeg", png: "image/png" } as const;

/**
 * Headers of a rendition: an image readable from any origin without cookies (the token carries the
 * right to read it, like a capability URL), nothing active, and kept by the browser for a year:
 * the token names the file's size and time, the plugin's version and the size, and changes with
 * any of them or the server's signing key, so its image never changes. `private` keeps it out of
 * shared caches.
 */
export const RENDITION_HEADERS = {
  "content-security-policy": "sandbox; default-src 'none'",
  "x-content-type-options": "nosniff",
  "access-control-allow-origin": "*",
  "cross-origin-resource-policy": "cross-origin",
  "referrer-policy": "no-referrer",
} as const;
export const RENDITION_CACHE = "private, max-age=31536000, immutable";
