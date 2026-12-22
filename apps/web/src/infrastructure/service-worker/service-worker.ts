/**
 * The service worker of the PWA (brief 11.9), served at `/sw.js` and built on its own by the
 * `fdash-service-worker` plugin in `vite.config.ts` (one self-contained script; its few imports,
 * `sw-routing.ts` and `randomUuid`, are bundled into it).
 *
 * It caches the app shell so fdash installs and opens offline, and it never holds back a new
 * version: navigations go to the network first and use the cached page only when the network
 * fails; a new worker takes over at once (`skipWaiting`, `clients.claim`) and removes the caches of
 * other builds. The API and its WebSocket are never intercepted. The app works fully without it.
 *
 * It receives files shared by another app only when the build's manifest offers fdash as a share
 * target (the share target module, OQ-9): the build passes the manifest's share route, or `null`.
 */

import { randomUuid } from "../random-uuid.ts";
import {
  chooseStrategy,
  isShareExpired,
  MANIFEST_PATH,
  manifestIconPaths,
  obsoleteCaches,
  parseShareEntry,
  precacheList,
  SHARE_CACHE,
  SHARE_NAME_HEADER,
  SHARE_TIME_HEADER,
  SHELL_PAGE,
  type ShareTargetRoute,
  shareEntryPath,
  shareLandingUrl,
  shellCacheName,
  stalePrecacheEntries,
} from "./sw-routing.ts";

/** Files of this build's bundle (hashed assets), filled in at build time. */
declare const __FDASH_PRECACHE__: readonly string[];
/** The share route of this build's manifest (`shareTargetRoute`), filled in at build time. */
declare const __FDASH_SHARE_TARGET__: ShareTargetRoute | null;

/** The parts of the service worker global scope used here (the DOM library has no worker types). */
interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

interface ServiceWorkerScope {
  readonly location: Location;
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: "install" | "activate", listener: (event: ExtendableEventLike) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEventLike) => void): void;
}

const scope = globalThis as unknown as ServiceWorkerScope;
const BUILD = import.meta.env.VITE_FDASH_BUILD ?? "dev";
const SHELL_CACHE = shellCacheName(BUILD);
const SHARE_TARGET = __FDASH_SHARE_TARGET__;

scope.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      const wanted = await precache();
      // `reload` skips the HTTP cache, so the shell is this build's and not an older copy.
      await cache.addAll(wanted.map((url) => new Request(url, { cache: "reload" })));
      const urls = (await cache.keys()).map((request) => request.url);
      await Promise.all(stalePrecacheEntries(urls, wanted).map((url) => cache.delete(url)));
      await scope.skipWaiting();
    })(),
  );
});

scope.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await Promise.all(obsoleteCaches(await caches.keys(), BUILD).map((name) => caches.delete(name)));
      await dropExpiredShares();
      await scope.clients.claim();
    })(),
  );
});

scope.addEventListener("fetch", (event) => {
  const request = event.request;
  switch (chooseStrategy(request, scope.location.origin, SHARE_TARGET)) {
    case "passThrough":
      return;
    case "navigation":
      event.respondWith(networkFirst(request, SHELL_PAGE));
      return;
    case "networkFirst":
      event.respondWith(networkFirst(request, request));
      return;
    case "cacheFirst":
      event.respondWith(cacheFirst(request));
      return;
    case "shareTarget":
      // Chosen only with a share route; whatever goes wrong, the app opens and asks nothing.
      if (SHARE_TARGET === null) return;
      event.respondWith(
        receiveShare(request, SHARE_TARGET).catch(() => Response.redirect(scope.location.origin, 303)),
      );
      return;
  }
});

/** The files to precache; the manifest's icons are read from the manifest itself. */
async function precache(): Promise<string[]> {
  let icons: string[] = [];
  try {
    const response = await fetch(MANIFEST_PATH, { cache: "reload" });
    if (response.ok) icons = manifestIconPaths(await response.json(), scope.location.origin);
  } catch {
    // Offline or a broken manifest: the shell works without cached icons.
  }
  return precacheList(__FDASH_PRECACHE__, icons);
}

/** The network's answer, whatever its status; the cached `fallback` only when the network fails. */
async function networkFirst(request: Request, fallback: Request | string): Promise<Response> {
  try {
    return await fetch(request);
  } catch (error) {
    const cached = await caches.match(fallback, { cacheName: SHELL_CACHE });
    if (cached !== undefined) return cached;
    throw error;
  }
}

/** Hashed assets never change under their name; a missing one stays a 404 (G40). */
async function cacheFirst(request: Request): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached !== undefined) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

/** Stores the shared files and opens the app, which asks where to upload them. */
async function receiveShare(request: Request, route: ShareTargetRoute): Promise<Response> {
  const form = await request.formData();
  const files = form.getAll(route.filesField).filter((value): value is File => value instanceof File);
  const id = randomUuid();
  await dropExpiredShares();
  const cache = await caches.open(SHARE_CACHE);
  const sharedAt = String(Date.now());
  await Promise.all(
    files.map((file, index) =>
      cache.put(
        new URL(shareEntryPath(id, index), scope.location.origin).href,
        new Response(file, {
          headers: {
            "content-type": file.type === "" ? "application/octet-stream" : file.type,
            [SHARE_NAME_HEADER]: encodeURIComponent(file.name),
            [SHARE_TIME_HEADER]: sharedAt,
          },
        }),
      ),
    ),
  );
  return Response.redirect(new URL(shareLandingUrl(id), scope.location.origin).href, 303);
}

/** Removes shared files the app never took. */
async function dropExpiredShares(): Promise<void> {
  const cache = await caches.open(SHARE_CACHE);
  const now = Date.now();
  for (const key of await cache.keys()) {
    if (parseShareEntry(key.url) === null) {
      await cache.delete(key);
      continue;
    }
    const response = await cache.match(key);
    if (isShareExpired(response?.headers.get(SHARE_TIME_HEADER) ?? null, now)) await cache.delete(key);
  }
}
