/**
 * The decisions of the service worker (brief 11.9) as pure functions, so they are tested without a
 * browser. The worker itself (`service-worker.ts`) only applies them to its events.
 */

/** Shell caches are named after the build, so a new build never reads an old build's files. */
const SHELL_CACHE_PREFIX = "fdash-shell-";
/** Files received through the share target until the app takes them; kept across builds. */
export const SHARE_CACHE = "fdash-share";
/** Query parameter naming the share the app is opened for. */
const SHARE_PARAM = "share";
/** Response headers of a stored shared file: its name (URI-encoded) and when it was shared. */
export const SHARE_NAME_HEADER = "x-fdash-name";
export const SHARE_TIME_HEADER = "x-fdash-shared-at";
/** Shares the app never took are removed after a day. */
export const SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** The cached page served for navigations while offline. */
export const SHELL_PAGE = "/index.html";
/** The page of a window with one tab: never answered with the whole app, as other navigations are offline. */
const WINDOW_PAGE = "/window.html";

const SHARE_ENTRY_PREFIX = "/__fdash-share/";
const API_PREFIX = "/api";

export function shellCacheName(build: string): string {
  return `${SHELL_CACHE_PREFIX}${build}`;
}

/** Caches an activated worker of `build` removes: shell caches of every other build. */
export function obsoleteCaches(names: readonly string[], build: string): string[] {
  const current = shellCacheName(build);
  return names.filter((name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== current);
}

/** The web app manifest; its icons are precached with it. */
export const MANIFEST_PATH = "/manifest.webmanifest";

/**
 * What the worker precaches when it installs: the shell page, the build's files and the manifest
 * with its icons (`manifestIcons`).
 */
export function precacheList(buildFiles: readonly string[], manifestIcons: readonly string[] = []): string[] {
  return [...new Set([SHELL_PAGE, ...buildFiles, MANIFEST_PATH, ...manifestIcons])];
}

/** Same-origin paths of the icons a manifest names; anything unexpected is skipped. */
export function manifestIconPaths(manifest: unknown, origin: string): string[] {
  if (typeof manifest !== "object" || manifest === null || !("icons" in manifest)) return [];
  const icons = manifest.icons;
  if (!Array.isArray(icons)) return [];
  const paths: string[] = [];
  for (const icon of icons as unknown[]) {
    if (typeof icon !== "object" || icon === null || !("src" in icon) || typeof icon.src !== "string")
      continue;
    const url = new URL(icon.src, `${origin}${MANIFEST_PATH}`);
    if (url.origin === origin) paths.push(url.pathname);
  }
  return paths;
}

/**
 * Where the manifest's `share_target` posts shared files (`path`, a same-origin path) and the form
 * field that holds them (`filesField`).
 */
export interface ShareTargetRoute {
  readonly path: string;
  readonly filesField: string;
}

/**
 * The share route a manifest declares: a multipart POST of files to a path of the app; `null`
 * without a share target or for one the worker cannot receive. The worker is built with it (the
 * manifest is generated at build time), so it receives shares exactly when the manifest offers
 * fdash as a share target.
 */
export function shareTargetRoute(manifest: Readonly<Record<string, unknown>>): ShareTargetRoute | null {
  const target = manifest.share_target;
  if (typeof target !== "object" || target === null) return null;
  const { action, method, enctype, params } = target as Record<string, unknown>;
  if (typeof action !== "string" || !action.startsWith("/") || action.startsWith("//")) return null;
  if (method !== "POST" || enctype !== "multipart/form-data") return null;
  const files =
    typeof params === "object" && params !== null ? (params as Record<string, unknown>).files : null;
  const first: unknown = Array.isArray(files) ? files[0] : null;
  if (typeof first !== "object" || first === null) return null;
  const name = (first as Record<string, unknown>).name;
  return typeof name === "string" && name !== "" ? { path: action, filesField: name } : null;
}

/**
 * Entries of the shell cache that are not part of this build (`precache` from {@link precacheList}):
 * builds without a build id share one cache name, so the files of the previous one are pruned.
 */
export function stalePrecacheEntries(urls: readonly string[], precache: readonly string[]): string[] {
  const wanted = new Set(precache);
  return urls.filter((url) => !wanted.has(new URL(url).pathname));
}

/**
 * How the worker handles a request:
 * - `passThrough`: not intercepted at all (other origins, the API and its WebSocket, other methods);
 * - `navigation`: network first; the cached shell page only when the network fails (offline);
 * - `cacheFirst`: hashed build assets, which never change under their name;
 * - `networkFirst`: other files of the app (manifest, icons), cached copy only offline;
 * - `shareTarget`: files shared by another app (a POST to the share route, when the build has
 *   one), stored for the app to take.
 */
export type FetchStrategy = "passThrough" | "navigation" | "cacheFirst" | "networkFirst" | "shareTarget";

/** The parts of a `Request` the decision reads. */
export interface RequestFacts {
  readonly method: string;
  readonly url: string;
  readonly mode: string;
}

export function chooseStrategy(
  request: RequestFacts,
  origin: string,
  shareTarget: ShareTargetRoute | null,
): FetchStrategy {
  const url = new URL(request.url);
  if (url.origin !== origin) return "passThrough";
  const path = url.pathname;
  if (path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)) return "passThrough";
  if (request.method === "POST" && shareTarget !== null && path === shareTarget.path) return "shareTarget";
  if (request.method !== "GET") return "passThrough";
  if (path === WINDOW_PAGE) return "passThrough";
  if (request.mode === "navigate") return "navigation";
  if (path.startsWith("/assets/")) return "cacheFirst";
  // The worker script is fetched by the browser itself; never answer it from a cache.
  if (path === "/sw.js") return "passThrough";
  return "networkFirst";
}

/** Where the app opens after receiving share `id`. */
export function shareLandingUrl(id: string): string {
  return `/?${SHARE_PARAM}=${encodeURIComponent(id)}`;
}

/** Cache key of the `index`-th file of share `id`. */
export function shareEntryPath(id: string, index: number): string {
  return `${SHARE_ENTRY_PREFIX}${encodeURIComponent(id)}/${index}`;
}

/** The share and position a cache key names, or `null` for any other URL. */
export function parseShareEntry(url: string): { readonly id: string; readonly index: number } | null {
  const path = new URL(url).pathname;
  if (!path.startsWith(SHARE_ENTRY_PREFIX)) return null;
  const [id, index, ...rest] = path.slice(SHARE_ENTRY_PREFIX.length).split("/");
  if (id === undefined || id === "" || index === undefined || rest.length > 0) return null;
  if (!/^\d+$/.test(index)) return null;
  try {
    return { id: decodeURIComponent(id), index: Number(index) };
  } catch {
    return null;
  }
}

/** The share id in the app's URL, or `null`. */
export function shareIdOf(url: string): string | null {
  const id = new URL(url).searchParams.get(SHARE_PARAM);
  return id === null || id === "" ? null : id;
}

/** The app's URL without the share parameter (after the share was handled or dropped). */
export function withoutShare(url: string): string {
  // The other parameters are kept as written: a URL serialiser would re-encode the folder address.
  const next = new URL(url);
  const kept = next.search
    .replace(/^\?/, "")
    .split("&")
    .filter((pair) => pair !== "" && pair.split("=", 1)[0] !== SHARE_PARAM)
    .join("&");
  return `${next.pathname}${kept === "" ? "" : `?${kept}`}${next.hash}`;
}

/** Whether a stored share, received at `sharedAt` (milliseconds, as text), is old enough to drop. */
export function isShareExpired(sharedAt: string | null, now: number): boolean {
  const time = sharedAt === null ? Number.NaN : Number(sharedAt);
  return !Number.isFinite(time) || now - time > SHARE_MAX_AGE_MS;
}
