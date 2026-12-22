import { extname } from "node:path";

/**
 * The policy of plugin page files (brief 8.7): `sandbox allow-scripts` gives a page an opaque origin
 * even when it is opened directly in a tab, so plugin code never runs with the app's origin; the
 * rest allows only the page's own files (no inline scripts), images and media from data and blob
 * URLs and from this server (capability URLs), and framing only by the app.
 */
const PLUGIN_PAGE_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/**
 * Headers of every plugin page file. A sandboxed page's requests come from an opaque origin, so
 * module scripts and fetches need `Access-Control-Allow-Origin: *` and `<img>` and `<script>` need
 * a cross-origin resource policy; the files are the plugin's own code, the same for every user.
 * The URL names the version, so the file never changes under it (immutable).
 */
export const PLUGIN_ASSET_HEADERS = {
  "content-security-policy": PLUGIN_PAGE_CSP,
  "x-content-type-options": "nosniff",
  "access-control-allow-origin": "*",
  "cross-origin-resource-policy": "cross-origin",
  "referrer-policy": "no-referrer",
} as const;

export const PLUGIN_ASSET_CACHE = "public, max-age=31536000, immutable";

const ASSET_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json",
};

/** Content type of a plugin page file by its extension; anything else is plain bytes. */
export function pluginAssetType(file: string): string {
  return ASSET_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
}

/**
 * Headers of file content read by capability (C-33): the file content policy (a sandbox, nothing
 * active), readable from any origin and without cookies, because plugin pages have an opaque
 * origin; the range headers are exposed so a page can read a file in parts.
 */
export const CAPABILITY_CONTENT_HEADERS = {
  "content-security-policy":
    "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
  "x-content-type-options": "nosniff",
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "content-range, content-length, accept-ranges, content-type",
  "cross-origin-resource-policy": "cross-origin",
  "referrer-policy": "no-referrer",
} as const;

/** The answer to a CORS preflight of a capability URL (a fetch with a `Range` header). */
export const CAPABILITY_PREFLIGHT_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD",
  "access-control-allow-headers": "range",
  "access-control-max-age": "600",
} as const;
