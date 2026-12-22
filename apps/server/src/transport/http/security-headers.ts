/**
 * Every Content-Security-Policy the server sends, in one place so they are reviewed together
 * (brief 12, m6-plan item 9). Each kind of response gets exactly one of them:
 *
 * - the web app's files (the page, its scripts, `sw.js`, the manifest): {@link APP_CSP};
 * - user file content (`/fs/content`, capability URLs): {@link FILE_CONTENT_CSP}, a sandbox where
 *   nothing runs;
 * - plugin page files: {@link PLUGIN_PAGE_CSP}, a sandbox with the plugin's own scripts only;
 * - everything else (JSON answers, errors, unknown routes): {@link DEFAULT_CSP}, which allows
 *   nothing, the safe answer for a response that names no policy of its own.
 *
 * The Vite dev server has its own, relaxed policy (`apps/web/vite.config.ts`), in development only.
 */

/**
 * The web app (brief 12: `default-src 'self'`). Scripts only from the app's own files, never
 * inline ones or `eval` (the app's schemas run without code generation, `jitless`). Styles come
 * from the app's stylesheet; `<style>` elements are allowed because Radix dialogs lock scrolling
 * with a generated `<style>` (react-remove-scroll, its rules depend on the scrollbar width, so no
 * hash fits); `style` attributes in markup stay forbidden (React sets styles through the CSSOM,
 * which CSP does not govern). Images also from data and blob URLs (icon masks, thumbnails),
 * `connect-src 'self'` covers the API and the event WebSocket (CSP Level 3: `'self'` matches
 * `ws:`/`wss:` of the same host), frames only of this origin (plugin pages), no plugins
 * (`object-src`), no `<base>`, forms only to this origin, and the app is never framed.
 */
export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "style-src-elem 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "frame-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * User file content (brief 12): a sandbox without scripts, forms, plugins or same-origin access
 * (`sandbox` with no allowances), so an HTML or SVG file opened directly never runs in the app's
 * origin; only passive images and media load, and the inline styles a browser's own image or text
 * view uses. No `frame-ancestors`: a plugin page (an opaque origin) may frame a capability URL.
 */
export const FILE_CONTENT_CSP = [
  "sandbox",
  "default-src 'none'",
  "img-src 'self'",
  "media-src 'self'",
  "style-src 'unsafe-inline'",
].join("; ");

/**
 * Plugin page files (brief 8.7): `sandbox allow-scripts` gives a page an opaque origin even when it
 * is opened directly in a tab, so plugin code never runs with the app's origin; the rest allows
 * only the page's own files (no inline scripts, so the theme script `fdash-theme.js` is a file),
 * images and media from data and blob URLs and from this server (capability URLs), and framing
 * only by the app.
 */
export const PLUGIN_PAGE_CSP = [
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

/** Any other answer (JSON, errors): nothing may load or run, and it is never framed. */
export const DEFAULT_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Headers of every file of the web app. */
export const APP_HEADERS = {
  "content-security-policy": APP_CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
} as const;
