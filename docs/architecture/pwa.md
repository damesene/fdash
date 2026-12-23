# PWA (M4)

Part of the [architecture overview](../architecture.md).

- The web app manifest `/manifest.webmanifest` (linked from `index.html`) is generated when the app
  is built (OQ-9): `generateWebManifest` (`apps/web/src/infrastructure/web-manifest.ts`) merges the
  base manifest (the app's name, `display_override`, its icons in `public/icons/`: SVG plus PNG 192
  and 512, maskable and monochrome) with the members the enabled web-core modules add
  (`ENABLED_MODULES.webManifest`; the share target module's `share_target`). The
  `fdash-web-manifest` plugin in `apps/web/vite.config.ts` runs it on the sources through Vite's
  `runnerImport` (with the `@fdash-app/source` condition, so the registry is read as it is now, never
  from a stale `dist`), writes it into the build (`dist/manifest.webmanifest`, which the server and
  the Docker image serve like any built file) and serves it from the dev server.
- The service worker is `apps/web/src/infrastructure/service-worker/service-worker.ts`, built by the
  `fdash-service-worker` plugin in `apps/web/vite.config.ts` after the app as one self-contained
  classic script, `dist/sw.js`, with the list of the build's hashed files baked in (so `sw.js`
  changes with every build) and the generated manifest's share route (`shareTargetRoute`: path and
  form field of its `share_target`, or `null`, as `__FDASH_SHARE_TARGET__`). Its decisions are
  pure functions in `sw-routing.ts`.
- Strategies: page loads network first, the cached `index.html` only when the network fails;
  `/assets/*` cache first (hashed, immutable); other app files (manifest, icons) network first;
  `/api` (HTTP and WebSocket) and every non-GET request except a POST to the build's share route
  (only when it has one) are never intercepted. The shell cache is named after `VITE_FDASH_BUILD`; a new worker installs with
  `skipWaiting`, claims open pages and deletes the other builds' shell caches, so it never holds a
  new version back.
- Registration (`infrastructure/service-worker-registration.ts`) runs after `load`, only in a
  production build in a secure context; failure is ignored and the app works without the worker.
- Share target (the `share-target` module, see [Features are modules](modules.md)): the worker stores the
  shared files in the `fdash-share` Cache Storage cache and redirects to `/?share=<id>`. The app
  reads them through the `SharedFilesSource` port (`web-core`, on `Platform.sharedFiles`; browser
  adapter `infrastructure/shared-files.ts`); the module asks for a folder in the folder picker
  (only writable folders can be chosen) and uploads through the normal upload path, in both
  layouts; cancelling the picker discards the share. Shares never taken are dropped after a day
  (also by a worker built without a share route, so nothing stays behind).
- The SPA fallback answers page loads (`Sec-Fetch-Mode: navigate`, else `Sec-Fetch-Dest:
document`, else `Accept: text/html`) outside `/api` and `/assets` with `index.html`; the mode
  counts because the service worker passes a page load on with the destination `empty`.
- The server sends `Cache-Control: no-cache` for the page (also the SPA fallback), `sw.js`, the
  manifest and icons, and `public, max-age=31536000, immutable` for `/assets/*`.
