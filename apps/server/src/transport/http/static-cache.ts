/** Hashed build assets never change under their name (Vite puts a content hash in it). */
const IMMUTABLE = "public, max-age=31536000, immutable";
/** Everything else may change with any deployment: the browser revalidates before each use. */
const REVALIDATE = "no-cache";

/**
 * `Cache-Control` of a file of the built web app, by its path relative to the web folder. The
 * page, the service worker (`sw.js`) and the manifest must never be served stale from an HTTP
 * cache, or a client would keep an old version (brief 11.9, ADR-0015).
 */
export function staticCacheControl(relativePath: string): string {
  return relativePath.startsWith("assets/") ? IMMUTABLE : REVALIDATE;
}
