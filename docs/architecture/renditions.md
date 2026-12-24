# Renditions and the content probe (ADR-0034, phase 1)

Part of the [architecture overview](../architecture.md).

- **Hints.** `POST /fs/hints` (`FileHints`, access-checked, at most 200 items) answers per file
  the content probe (`probe`) and the rendition state (`rendition`): the core reads at most the
  first 8 KiB and evaluates the file types' declarative `content` rules (domain `probeContent`:
  priority, then the longer match); for renditions it picks the provider by role (a third-party
  plugin before a built-in one; extension or file type), the bucket from the client's `edge`
  (domain `renditionBucketFor`, 128 to 2048) and signs a token (`rendition-token.ts`, HMAC,
  version `r2`, expiry at the end of its six-hour step plus 18 hours, so 18 to 24 hours; ADR-0034
  amendment 2026-12-23). States: `ready` (cached), `available`, `failed`, `none`; `ready` and `available` carry
  what the cache knows of the file at any bucket (`cachedFacts`): a placeholder and the source
  image's pixel size (`pixelSize`, API 5.5.0), so a viewer's large bucket gets the placeholder
  the list's thumbnail brought.
- **Rendering.** `GET /fs/rendition?token=` (`ReadRendition`, identity from the token) serves the
  cached bytes or asks `RenditionRenderer`: one render at a time per plugin, duplicate requests
  joined, requests whose caller left dropped, a call timeout (`renderTimeoutMs`), and the host
  recycled after a failed call. The plugin reads the file through the host's source stream
  (`renditions.render`, capability `renditions`) and answers WebP bytes plus a placeholder
  (ThumbHash) and the source's upright pixel size (`source-size`, optional). An expired token is
  `PERMISSION_DENIED`. Headers: `Cache-Control: private, max-age=<seconds left on the token>,
  immutable`, `Access-Control-Allow-Origin: *`, CSP sandbox, `nosniff`. Clients recover from an
  expired token without an error: the list asks for hints again every step and once after a
  picture fails to load (`RowThumbnailImage.onFailed`), the image viewer once after a failed read
  (`RenditionStore.loadFresh`).
- **Cache.** `FsRenditionCache` (`fdash-adapters`, port `RenditionCache`): files under
  `<config>/cache/renditions/<xx>/<hash>.<format>`, an SQLite index (`index.db`, version 2) with
  key, size, source size, placeholder and last use, LRU eviction above `renditions.cacheMegabytes` (default 1024) and
  remembered failures (at most 100,000). The key holds the path, size, mtime, plugin id and
  version, bucket and format. Only the server writes it. The Rust core also remembers files whose render
  crashed the plugin or ran out of time, in memory only and for every size (`fatal_files.rs`, ADR-0040).
- **Worker threads for one plugin.** Only the JavaScript form of the renditions plugin uses them, which no longer ships
  but is kept until both forms are measured (ADR-0042). `ForkPluginHostPool` starts a host with `--allow-worker` and
  offers `wasm.threads` only to entries of `trustedWorkerPlugins`: the built-in `renditions` plugin
  with the SHA-256 of its package (`pluginPackageDigest`) taken from the app folder at startup and
  checked again at every activation.
- **Built-in plugin.** `plugins/renditions`, in Rust: JPEG, PNG and WebP to WebP at every bucket, EXIF
  orientation and the EXIF thumbnail fast path, header checks before decoding (64 MiB, 24 MP),
  `zune-jpeg` for JPEG, the crate `png`, Google's libwebp for WebP both ways, `fast_image_resize`. The JavaScript form:
  `wasm-vips` with worker threads, else the Squoosh codecs (`@jsquash/*`).
- **Web (feature module `thumbnails`, C-127).** The file lists' row decorator extension point
  (`FileListRow.leading`, the visible 50-row blocks of `useVisibleBlocks`) runs the module's
  `ThumbnailsDecorator`, which calls `useThumbnails`: with the module's device setting `shown` on,
  one hints request per block (web-core `renditionItems`: files an enabled rendition plugin may
  cover, by extension or by type, with `probe` where the extension is missing or ambiguous), cached
  per file revision for one token step, and per row a `thumbnailLeading` (rendition URL from
  `CoreClient.renditionUrl`, ThumbHash decoded to a tiny PNG by `placeholderImage`). ui-kit
  `RowThumbnail` draws the placeholder, then the picture, and falls back to the type icon; a
  picture that fails to load with a token not seen failing before renews its block's hints
  (`onFailed`, an expired token). Off, the module asks nothing.
- **Viewers** (ADR-0034 amendment "viewer use, as built"). A page whose plugin uses
  `frame.renditions` asks with the frame call `rendition.url` (`{ path, edge }`, edge in device
  pixels) and gets `{ url?, edge?, pixelSize?, placeholder? }` (contracts `FrameRenditionSchema`;
  apps/web `frameCalls.rendition` asks `POST /fs/hints` for one file, web-core `frameRendition`
  maps the hint, `CoreClient.renditionUrl` is absolute). A viewer's `FrameHost` asks for the opened
  file's rendition at the frame's fitted size (`FrameConnection.frameSize`) while the frame
  loads, like its content URL (`Prefetched`), and `init.rendition` carries it when it came by
  `ready`. The image viewer draws the placeholder at once, then the rendition, the original only
  when zoom needs more pixels (`plugins/image-viewer/src/sources.ts`), and fetches the next and
  previous images' renditions ahead into a bounded `RenditionStore`.
- **Content probe beyond the list (follow-up c).** One function decides a file's type, web-core
  `decideFileType` (a probed type first, else the name; says whether the content or the name
  decided, `pending` while a probe runs): row icons (`rowIcon`), viewers (`viewersFor`), Info and
  the thumbnails module use it. Answers are cached per file revision (path, size, mtime) and plugin
  set twice: in the core (`GetFileHints`) and in the browser (web-core `ContentTypes`, one store
  per core client, `useContentTypes`). Two looks: `list` (only rows whose extension is missing or
  claimed by several types, the types declaring the extension) and `open` (opening a file with
  Enter, a tap, F3 or "Open with…", and Info: every file; `anyType` in `POST /fs/hints`, API
  5.5.0: when no type of the extension matches, the other types' magic rules are tried, never
  the text rule, so a PNG named `.txt` is an image and an SVG stays an image). The viewer choice
  then drops extension and MIME matches that contradict the content, and a viewer declaring no
  types opens the types its extensions belong to alone. The File types page shows each type's
  content rules (priority first) and explains them.
- **Web.** `TabList` takes the visible 50-row blocks (`useVisibleBlocks`) for plugin columns, the
  content probe (`useContentProbe`: web-core `probedFiles`, rows' probed icons, the neutral icon
  until the answer) and the row decorators of feature modules.
- **List thumbnails are the feature module `thumbnails`** (follow-up a, ADR-0031): web-core
  `modules/thumbnails` (`THUMBNAILS_MODULE` declares the device setting `shown`, on by default;
  `renditionItems`, `mayHaveRendition`, `LIST_THUMBNAIL_EDGE`), apps/web `modules/thumbnails`
  (its `rowDecorator` asks one hints request per block with `rendition` while the setting is on,
  cached per file revision; `placeholderImage` decodes the ThumbHash; its string "Thumbnails in the
  list"). It draws with the generic ui-kit row decoration `thumbnailLeading` (`RowThumbnail`: the
  placeholder, then the picture, falling back to the type icon), which knows no renditions. Switched off or removed, nothing asks for renditions and rows keep
  their icons.
