# ADR-0034: File renditions (thumbnails) and ThumbHash placeholders from plugins

- **Status:** Accepted (decided by the owner 2026-12-22; phase 1 before the 0.9 release)
- **Date:** 2026-12-22
- **Since then:** the renditions plugin is written in Rust and needs no worker threads, so the exception for
  `--allow-worker` with the capability `wasm.threads` was removed on 2026-12-25 (ADR-0042).

## Context

Pictures load slowly: the image viewer fetches the original file, and the file list can only
show a type icon. The owner wants smaller versions of a file ("renditions") that load fast, usable
both by viewers and in the file list in place of the icon, plus a blurred placeholder that shows at
once while the rendition loads. It must be clean, and a plugin that makes renditions must still be
one package (manifest, server code, optional page), with no separate back end to deploy.

Constraints: plugins never use native addons and never touch the file system directly (AGENTS.md);
decoding untrusted files is risky and belongs in a sandboxed process (principles 3 and 15); a
listing of 10,000 entries must stay within its budget; the core knows no file formats (as with the
zip download, ADR-0033).

## Decision

**A rendition role.** A plugin declares in its manifest that it makes renditions, for which file
types (by the file types of ADR-0026 and OQ-7, extensions or MIME types), through a server-side
operation with a new capability. The core finds it by that role, never by a plugin id; with
several, the user's choice and the usual order decide, like viewers ("Open with…", L5).

**What the core asks.** "A rendition of this file of at most N pixels on its longer edge, as one
of these raster formats." The plugin reads the file through its granted read access and answers
with the image bytes (WebP, JPEG or PNG; never SVG) and, optionally, a placeholder: a ThumbHash
(about 25 bytes) computed from the small image it already holds, so the file is decoded once. The
placeholder is named by its format in the data (`{ format: "thumbhash", value }`), so another
format can be added without a migration.

**Sizes.** The request carries a size in pixels. In phase 1 the core accepts only fixed buckets of
the longer edge (128, 256, 512, 1024, 2048) and the client picks the smallest bucket at least as
large as its display size times the device pixel ratio. The buckets are one table in the core's
size policy (`RenditionSizePolicy`): the wire format, the cache key and the plugin interface
already carry any size, so allowing arbitrary sizes later changes only that policy (and its
rate limits), not the contract.

**Running.** Renditions are made on demand, for what is in view first, in the plugin sandbox
process with limits on memory, time, concurrency and input size (megapixels, against decompression
bombs). Requests for rows that scrolled away are cancelled. They are not jobs in the jobs UI; a
"make renditions for this folder" job may come later.

**Cache.** The core stores rendition bytes under the configuration directory
(`/config/cache/renditions`), never in the user's folders, with a size limit (default 1 GiB,
configurable) and least-recently-used eviction. The key includes the file's identity and change
(path, size, mtime), the plugin id and version, the size bucket and the format, so a changed file
or plugin gets new renditions without explicit invalidation. Placeholders (tens of bytes) are
stored in SQLite under the same key. Renditions are served through capability URLs (C-33) with
long-lived caching, since the URL changes with the file.

**Client.** The fdash web app, not a plugin page, draws renditions and placeholders: the file list
is core UI. The list asks for the placeholders and rendition state of the rows in view in one
batch request (not in the listing DTO, which keeps its budget), decodes a ThumbHash in the browser
at once (a small MIT decoder) into a tiny image shown blurred, and swaps in the rendition when it
has loaded. Without a rendition plugin, or for a file it does not cover, the type icon stays. A
viewer page asks the core, over the frame protocol, for the URL of a rendition of the size it needs
and loads the original only when zoomed past it.

**Settings.** One device setting, "Thumbnails in the list": on (default) or off. Icon size and
other arrangements (list, grid) are separate settings for later and are not part of this decision.

**Phases.** Phase 1 (before 0.9): the role, contract, cache, batch placeholders, list thumbnails,
viewer use, and a built-in plugin that serves the thumbnail embedded in a photo's EXIF data and
its ThumbHash, in plain JavaScript. Phase 2 (after 0.9): full decoding and resizing with
WebAssembly codecs for any size and more formats (first checking whether a JavaScript plugin may
load its own `.wasm` before L8), then more providers (audio cover art, a PDF's first page, a video
frame).

## Amendment: content probe (decided under owner delegation, 2026-12-22)

Some extensions are ambiguous (`.ts` is MPEG transport stream video or TypeScript) and some files
have none (`README`, `LICENSE`, logs). A file type may therefore also declare content rules,
declaratively in the manifest, never as plugin code:

- `magic`: bytes at offsets (MPEG-TS: `0x47` at 0, 188 and 376; JPEG, PNG, PDF, ZIP likewise);
- `text`: a core rule: no NUL byte, valid UTF-8 (or Latin-1) and almost no control characters in
  the first bytes, as `git` and `file` decide.

The core reads at most the first 8 KiB and evaluates the rules itself; no plugin runs. It probes
when a file is opened (Enter, tap, F3, "Open with…") and in Info, and in the list only for visible
rows whose extension is ambiguous or missing, in the same batch request as the placeholders. The
result is cached under the same file identity key as renditions. A content match outranks an
extension match; without a match the extension decides as today. The listing itself never reads file
content, so a row with an ambiguous extension first shows a neutral file icon (not a guess that
might flip from text to video) and gets its type icon when the batch answers, usually within the
first moments of showing the folder; from the cache it is immediate. The File types page shows the
content rules. Delivered with renditions phase 1; until then `.ts` stays with the text viewer.

## Amendment: lessons from comparable systems (2026-12-22)

Checked against Immich (thumbnail, preview and ThumbHash per asset, ThumbHash computed from the
small image), Nextcloud (on-demand providers, few fixed sizes since version 25, non-image providers
off by default for security), the freedesktop thumbnail standard (128, 256, 512, 1024 and a `fail`
cache) and shared-mime-info (the long-standing `.ts` video versus Qt Linguist misdetection). The
design holds; three refinements follow:

- **Failures are cached.** A file the plugin cannot render (broken, too large, unsupported
  variant) is remembered under the same key as a negative entry, so it is not retried on every
  view; a changed file or plugin version retries.
- **Content rules carry a priority.** Overlapping magic (shared-mime-info once let a DTS audio rule
  win over MPEG-TS) is resolved by an explicit priority on each rule, then by the longer match;
  the File types page shows the priority.
- **Phase 2 codec.** The first candidate is libvips compiled to WebAssembly (`wasm-vips`, many
  formats, runs in Node), slower than native libvips but cached and inside the sandbox; native
  image libraries in the core stay out, as the core knows no formats.

## Amendment: common images in phase 1 (owner 2026-12-22)

With the Wasm component loader done (ADR-0037), phase 1 also renders JPEG, PNG and WebP at every
size bucket, so ordinary images (no embedded EXIF thumbnail) get list thumbnails and screen-sized
viewer renditions before 0.9. A half-day feasibility check of a WebAssembly codec (`wasm-vips` or
the Squoosh codecs) inside the plugin sandbox comes first; if it fails, pure JavaScript decoders
with a megapixel limit take its place. Further formats and providers stay in phase 2.

## Amendment: codec choice (owner 2026-12-22)

The spike (`spikes/image-codec/README.md`) measured `wasm-vips` about four times faster than the
Squoosh codecs and at about half their memory, but libvips needs worker threads and a worker
started with `execArgv: []` runs outside Node's permission model. The owner chose `wasm-vips`
under a narrow exception that only the core grants:

- `--allow-worker` (and the hello capability `wasm.threads`) go to one plugin process only: the
  built-in renditions plugin, recognised by an allowlist of its id **and** the SHA-256 of its
  installed package (`manifest.json` and the `.js`, `.mjs`, `.cjs` and `.wasm` files of `dist`),
  taken from the copy shipped in the app folder when the server starts and recomputed each time
  the host starts. A manifest never obtains it: `wasm.threads` is not among the capabilities the
  core offers to every plugin, a third-party plugin naming it in `uses` gets neither the flag nor
  the capability, and a changed package of the built-in plugin loses both (with a warning).
- The plugin keeps the Squoosh codecs (`@jsquash/jpeg`, `png`, `webp`, `resize`) behind the same
  codec interface. It uses them when the core did not grant worker threads or `wasm-vips` does not
  load, so a mismatch degrades to slower thumbnails, never to none.
- Proven by `apps/server/src/plugins/plugin-renditions.process.test.ts` (trusted host renders with
  worker threads; a changed package and a third-party plugin run without `--allow-worker`) and
  `fork-plugin-host-pool.process.test.ts`.

Measured with the built plugin under the plugin host's permission flags (12 MP JPEG of 8.6 MB,
Node 26.15, a shared and loaded machine, so absolute times vary): `wasm-vips` first 256 px
thumbnail about 0.8 to 1.2 s including loading the library, then about 0.46 s; peak RSS about
230 to 350 MB. Squoosh first thumbnail about 1.5 to 3.0 s, then about 1.5 to 1.9 s; peak RSS about
520 to 775 MB.

## Amendment: as built in phase 1 (2026-12-22)

Where phase 1 differs from the text above, and why:

- **The core picks the bucket.** Clients send the longest edge they show (`POST /fs/hints` `edge`);
  the size policy maps it to 128, 256, 512, 1024 or 2048. The list always asks 128 (a 32 px icon at
  a pixel ratio of 4), so every density shares one rendition.
- **Where renditions run.** In the plugin's host process, under the same permission flags as every
  plugin process (not a separate sandbox process): one render at a time per plugin, a call timeout
  (`renditions.renderTimeoutSeconds`, default 15), and the host is started afresh after a failed or
  hanging call. Since follow-up (d) (2026-12-23) any plugin host whose resident set is above
  `plugins.recycleAboveMegabytes` (default 600, about twice the measured `wasm-vips` peak) once
  its calls have ended is released and started afresh before the next call, never mid-call, not
  counted as a failure; a host recycled 3 times within the crash window is logged as an error.
- **Matching.** The rendition role names extensions and file types, not MIME types (listings carry
  none).
- **Tokens.** A rendition URL carries an HMAC token of the user, path, size, mtime, plugin version
  and bucket, without expiry, so the bytes can be cached as immutable; a changed file or plugin
  gives a new token, a stale one answers `NOT_FOUND`. The signing key is made at each start, so
  browsers fetch again after a restart (from the core's cache).
- **Failures.** `unsupported`, `invalidInput` and `notFound` from the plugin are cached as failures
  (the hint says `failed`); the plugin's limits (64 MiB input, 24 megapixels) answer `unsupported`
  as the plugin error codes have no "too large". `GET /fs/rendition` answers 501 for them, cached
  for five minutes. A truncated JPEG is not a failure with `wasm-vips`: libvips draws what it
  could decode.
- **EXIF fast path.** A JPEG's embedded thumbnail is used when it is at least the bucket's size and
  has the photo's shape (within 2 %); the ThumbHash is computed from the rendered image.
- **Probe.** The list probes visible rows (neutral icon until the answer). Since follow-up c
  (2026-12-23) opening a file (Enter, tap, F3, "Open with…") and Info probe every file with a
  second look (`anyType`): when no type declaring the extension matches, the other types' magic
  rules are tried (not the text rule, so text in a binary format's name keeps its type), so a
  wrong extension is found. One web-core function, `decideFileType`, decides the type everywhere;
  answers are cached per file revision in the core and in the browser. The File types page shows
  each type's content rules. The built-in File types plugin (1.2.0) adds rules so a type covers
  its own containers: Office and EPUB files are ZIP (priority 40, below Archive's), Word 97 files
  OLE, M4A audio and HEIC and AVIF images ISO media brands.
- **List thumbnails are the feature module `thumbnails`** (follow-up a, 2026-12-23, ADR-0031
  amendment): it draws the picture in place of a row's icon through the generic row decoration
  extension point and declares its device setting through module device settings (device
  settings format 7; a version 6 choice is not carried over).
- **Viewer use is not built** in phase 1: it needs a frame call that was being changed at the same
  time. Built afterwards: see "Amendment: viewer use, as built".

## Amendment: viewer use, as built (owner 2026-12-22, STATUS queue item 7 (b))

The image viewer shows a large rendition first, phones above all:

- **Frame protocol.** A new frame call `rendition.url` (`{ path, edge }` with `edge` the longest
  edge the page draws, in device pixels) answers `{ url?, edge?, pixelSize?, placeholder? }`
  (contracts `FrameRenditionSchema`). It is a capability, `frame.renditions`, that the host lists
  in `init.capabilities` and a page declares in its manifest's `capabilities.uses`; the web app
  reads it from the plugin DTO's new `capabilities` (API 5.5.0). It needs `permissions.fs`, never
  makes a rendition (reading `url` does) and the page never builds a URL: `url` is the core's
  capability URL (absolute `CoreClient.renditionUrl`). No `url`: no rendition plugin covers the
  file or it failed, the page shows the original. The protocol stays version 2: the addition is
  a capability (ADR-0020), and `init` gains the optional `rendition`.
- **At once, no extra request.** A viewer's `FrameHost` asks for the opened file's rendition at
  the frame's size (`FrameConnection.edgeInDevicePixels`; since 2026-12-23 the fitted size, see
  the amendment below) while the frame loads, beside its
  content URL; `init.rendition` carries the answer when it came by `ready`, else it answers the
  page's first `rendition.url` for the file when its size covers the ask (the SDK does the same
  with `init.rendition`). So the placeholder and the source's size arrive with `init`.
- **Placeholder and size from any bucket.** `POST /fs/hints` now gives `ready` and `available`
  the placeholder and the source's pixel size of the file's cached renditions at any bucket
  (`cachedFacts`), so a viewer asking for 2048 gets the placeholder the list's 128 thumbnail
  brought. The plugin reports the source's upright size (WIT `rendition.source-size`, optional;
  the SDK's `RenditionImage.sourceSize`); the cache index stores it (index version 2, a cache, so
  the old index is dropped). Without it, a rendition smaller than its bucket is the whole image
  (never enlarged), so its size is the source's. Nothing is cached when the list had thumbnails
  off and the file was never shown: then no placeholder shows, and the page asks again for the
  size once the rendition is made.
- **What loads.** The page asks for the fitted size (the stage's longer edge times
  `devicePixelRatio` while the source's size is unknown, else the fitted picture's); the core
  rounds up to its buckets. The original instead, at once, when the page cannot gain: no
  rendition, or the source not larger than the bucket (by pixel size), or, with the pixel size
  unknown, a file no larger than a rendition's estimated bytes (`edge² × 0.75 × 0.25 B`: WebP of
  a photo at quality 80 is one to two bits per pixel; 786 KB at 2048). The opened file's size
  comes from `stat` only in that last case. The original later, when zoom draws more device
  pixels than the rendition has (Actual size on any screen; on a phone at 2.6 sooner), decoded
  off screen and swapped into the same layout box. A format the browser cannot draw uses the
  rendition always (no such format is covered yet: the renditions plugin decodes JPEG, PNG and
  WebP only).
- **Ahead.** After the shown picture is drawn, the next and previous images' renditions are asked
  for and fetched into a store of at most three (shown, next, previous; object URLs of the
  bytes); stepping on cancels the fetches no longer next to the shown image (`AbortController`).
- **Versions.** API 5.5.0 (hint `pixelSize`, plugin DTO `capabilities`), WIT and SDK stay 0.5.0
  (unpublished; the frame call is announced by its capability and the record field is optional),
  image viewer 1.3.0, renditions plugin 1.1.0.

## Amendment: rendition size and zoom steps, as built (owner 2026-12-23)

Phones loaded more than they show: the host asked the frame's longer edge times the full pixel
ratio (2048 for any photo on a 412 x 839 phone at 2.625, and for a 4:3 photo on a 1280 x 720
desktop drawn 960 x 720).

- **One rule, shared** (contracts `plugins/rendition-fit.ts`, re-exported by the SDK's `web`
  entry): `fittedEdge(stage, ratio, pixelSize)` is the picture fitted to the stage in device
  pixels for its aspect, the ratio capped at 2 (`MAX_RENDITION_PIXEL_RATIO`); the stage's longer
  edge while the pixel size is unknown. `defaultFittedEdge` caps it at 1024 (`SMALL_STAGE_EDGE`)
  on a small stage, one whose longer CSS edge is at most 1000 (`SMALL_STAGE_CSS_EDGE`). The core
  rounds up to its buckets, which stay 128, 256, 512, 1024 and 2048. Expected and tested: phone
  412 x 839, landscape or portrait 12 MP: 1024; desktop 1280 x 720 at ratio 1, 4:3: 1024;
  2560 x 1440 at 1 or 1280 x 720 at 2: 2048.
- **The host's first ask.** `FrameConnection.frameSize()` (CSS size and ratio) replaces
  `edgeInDevicePixels`. `FrameHost` asks at `defaultFittedEdge` without the pixel size; when the
  answer brings it (cached facts) and the fitted size is at most half the answered bucket, it asks
  once more at the fitted size (a hints answer, no image bytes). A rendition answered with the
  source's pixel size answers the page's first ask whatever size it asks
  (`preloadedRenditionFits`, used by the SDK and the host alike): fdash sized it to the source
  fitted in the frame, which the page's stage lies within.
- **Placeholder without list thumbnails.** The placeholder and the source's size came only from
  renditions the list's thumbnails (the feature module `thumbnails`) had cached, so the core
  viewer depended on a feature module. The host's first ask now sets the hints item's new `facts`
  (API 5.6.0, at most one item per request): when no placeholder of the file is cached, the core
  makes its smallest rendition (128) through the renderer in the plugin host, which caches it, and
  answers its placeholder and pixel size. Chosen over the host fetching a 128 rendition's bytes
  and asking again (two more round trips, image bytes the host does not need) and over computing a
  placeholder outside a rendition (a second decoder). The cost is one extra decode of the source
  per file opened in a viewer while nothing of it is cached; the list's thumbnails, when on, make
  the same 128 rendition, so with them nothing extra is made.
- **Settings** (image viewer 1.4.0, `contributes.settings`): "Image size on small screens" and
  "Image size on large screens", stored as `small`, `medium`, `large`, `auto` (shown "Small
  (faster)", "Medium", "Large (sharper)", "Auto (match the screen)" through the new form schema
  field `enumTitles`), both `auto` by default. One table in the plugin (`LEVEL_EDGES`) maps
  small 512, medium 1024, large 2048; `auto` is `defaultFittedEdge`. The page reads them through
  the new frame call `settings.get` (capability `frame.settings`, SDK `page.settings()`); the
  host reads them while the page loads. With a level other than `auto`, the page asks again when
  the preloaded answer is the wrong bucket (`askAgain`).
- **Zoom steps.** Zoom past the shown rendition's pixels asks a rendition at the drawn size
  (ratio capped at 2): a larger bucket when fdash has one (1024, then 2048), decoded off screen
  and swapped in the same box; the original only when fdash has none larger. Actual size (100 %)
  loads the original at once, as before.

## Amendment: rendition token expiry and key rotation (owner 2026-12-23)

The review of M6 (M6-31) found that a rendition token, once given, stayed valid until the server
restarted: whoever had the URL could read the picture without access (access is checked when the
token is given, not when it is read). Owner decision: tokens expire after at most 24 hours and the
signing key rotates daily.

- **Expiry.** The token payload is version `r2` and carries `x`, its expiry. Tokens made within one
  six-hour step of the clock share their expiry (the end of the step plus 18 hours), so a rendition
  keeps one URL, and the browser one cached copy, for a step; a token lives 18 to 24 hours.
  `ReadRendition` refuses an expired token with `PERMISSION_DENIED`. `Clock` is injected into
  `GetFileHints` and `ReadRendition`; the life and step are constants in `contracts` and
  `application`, compared by a test.
- **Key rotation.** `RotatingUrlSigner` (adapters-node) signs with a random key per day of the
  clock and verifies with the current or the previous day's key, so a token made just before a
  rotation lives its whole life; older keys are forgotten. Keys stay in memory only (a restart still
  ends every link). It signs the plugin file links (C-33, one hour) too.
- **Caching.** `Cache-Control: private, max-age=<seconds left on the token>, immutable`: the image
  under one URL still never changes, but the browser drops it when the token expires.
- **Recovery.** The list asks for hints again every step (the query's `staleTime` and
  `refetchInterval`), and once more for a block whose picture fails to load with a token not seen
  failing before (`RowThumbnailImage.onFailed`), so an expired token is replaced without a visible
  error; the type icon stands in meanwhile. The image viewer's `RenditionStore.loadFresh` asks for
  the rendition once more when a read fails and reads the new URL if it differs.

## Alternatives considered

- **Plugin-registered HTTP functions** (a plugin declares its own endpoint, the core forwards
  requests): most general, but every plugin would handle caching, limits, access and response
  formats itself, and the attack surface grows with each plugin. Rejected.
- **Downscaling in the browser:** saves nothing, the original is still downloaded. Rejected.
- **BlurHash** instead of ThumbHash: tunable by its component count, but keeps neither the aspect
  ratio nor transparency and renders a less faithful image. Rejected; the named format leaves room
  to add it.
- **Arbitrary sizes now:** worse cache hit rates and an easy way to load the server with distinct
  sizes. Deferred behind the size policy.
- **Placeholders inside the listing DTO:** instant, but a cache lookup per entry would cost the
  listing budget for 10,000 entries. Rejected in favour of a batch for the rows in view.

## Consequences

- New contract surface (manifest role, capability, plugin operation kind, batch placeholder route,
  rendition capability URLs, frame call for viewers): API minor bump, SDK minor bump, STATUS "To
  confirm afterwards" entries when implemented.
- The core gains a disk cache with eviction and its configuration key.
- The list gains a thumbnail cell variant in ui-kit `FileList`, driven by data, not by layout
  conditions.
- Phase 2 depends on loading WebAssembly from a plugin; until then only photos with embedded EXIF
  thumbnails get list thumbnails, and viewers use the original for larger sizes.
