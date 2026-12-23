/** Content types of the formats a rendition comes in (ADR-0034). */
export const RENDITION_TYPES = { webp: "image/webp", jpeg: "image/jpeg", png: "image/png" } as const;

/**
 * Headers of a rendition: an image readable from any origin without cookies (the token carries the
 * right to read it, like a capability URL) and nothing active. `private` keeps it out of shared
 * caches.
 */
export const RENDITION_HEADERS = {
  "content-security-policy": "sandbox; default-src 'none'",
  "x-content-type-options": "nosniff",
  "access-control-allow-origin": "*",
  "cross-origin-resource-policy": "cross-origin",
  "referrer-policy": "no-referrer",
} as const;
/**
 * How long the browser keeps a rendition: until its token expires (at most a day, ADR-0034
 * amendment 2026-12-23), `immutable` within that time because the token names the file's size and
 * time, the plugin's version and the size, so the image under one URL never changes.
 */
export function renditionCacheControl(maxAgeSeconds: number): string {
  return `private, max-age=${String(Math.max(0, Math.floor(maxAgeSeconds)))}, immutable`;
}
