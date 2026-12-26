# Plugin pages and viewers (M5, layer 5)

Part of the [architecture overview](../architecture.md).

Server side (brief 8.7, 14.1 item 6):

- Page files. `GET /plugins/:id/:version/assets/*` (`ReadPluginAsset`) serves a file of an
  enabled plugin, of its current version only, and only below the folder of one of its declared
  pages or `assets/`, so server code and the manifest are never served; a
  page must lie in a folder of its own (`checkManifest`) and exist (`FsPluginDiscovery`). Files go
  through the `PluginAssetReader` port (`FsPluginAssetReader`: links are followed only inside the
  plugin folder). Every answer, errors included, carries `Content-Security-Policy: sandbox
  allow-scripts; default-src 'none'; script-src 'self'; ... frame-ancestors 'self'` (no inline
  scripts; a page opened directly in a tab still has an opaque origin), `nosniff`,
  `Access-Control-Allow-Origin: *` and `Cross-Origin-Resource-Policy: cross-origin` (the page's
  requests come from an opaque origin) and `Cache-Control: public, max-age=31536000, immutable`
  (the version is in the URL). Clients never build this URL: `CoreClient.pluginAssetUrl`.
- Capability URLs (C-33). `GET /plugins/:id/file-url?path=` (`CreateFileUrl`) answers a token for
  one file the caller may read, only for an enabled plugin whose manifest grants
  `permissions.fs: "read"`. The token is `<payload>.<HMAC-SHA256>` in base64url (`UrlSigner`
  port, `RotatingUrlSigner`: HMAC-SHA256 with a random in-memory key per day, the previous day's
  key still verifying): it names the path, the user, the
  plugin and the expiry (3600 s), so nothing is stored. `GET /fs/cap?token=`
  (`ReadContentByCapability`, no identity, cookies ignored) checks the signature, the expiry and
  that the plugin is still enabled and may read files, then reads as the token's user (access
  checked again). Answers support `Range` (shared with `GET /fs/content` in
  `fdash-core-api` `streams/content_answer.rs`), carry the file content CSP, `nosniff`, `Access-Control-Allow-Origin: *`,
  exposed range headers and `Cross-Origin-Resource-Policy: cross-origin`; `OPTIONS` answers a
  preflight for `Range`. A restart ends every token. The token is in the query because it carries
  the path and may be longer than a path parameter.
- `GET /plugins` lists each plugin's `viewers` and `fileTypes` (icons sanitised by the discovery
  with the command icon sanitiser, ADR-0026). The host offers capabilities `frame.v2` and
  `frame.viewer.showing` (plugin API 0.4, OQ-12); `frame.v1` (frame protocol 1) is withdrawn (M5-7).

Web side:

- Which viewers open a file is pure web-core (`plugins/viewers.ts`, `viewersFor`): the user's
  choice per extension (settings `defaultViewers`), else extension, MIME type (guessed from the
  extension, `file-match.ts`) and file type, a third-party plugin before a built-in one on a tie
  (decisions-log). File types resolve the same way (`resolveFileType`).
- A viewer is a tab (ADR-0038): the kind `viewer` (web-core `tab-kinds/viewer/`), whose data are the viewer, the file
  it shows now and the tab it came from. `viewer-tabs.ts` holds the rules: `openViewer` (a new tab beside the one it came
  from, or the tab that shows the file with that viewer already), `leaveViewer` (`close` for Escape and Back, `keep` for
  the key of View; a locked viewer is only left), `switchViewer` and `followShownFile`. Which tabs are on screen
  says `tabsOnScreen` (web-core `layout/`).
- The header of a viewer has the buttons of `VIEWER_HEADER_COMMANDS` that can run (`ViewersView.commandOn`): another viewer,
  a window of its own, back from it. No X: its tab has one (owner decision 2026-12-25). The header of a plugin's own page has only its name.
- Where a viewer or a plugin's page opens is one function, `openBeside` (`tab-kinds/open-beside.ts`; owner decision
  2026-12-25): at the end of the panel opposite the tab it came from, so that stays in view, or right behind it in the
  single layout. A full panel is said and nothing opens. When such a tab goes, its panel shows the tab it covered
  (`successorIn`, from the panel's `shownBefore`, which `shown-before.ts` keeps after every action).
- Commands `entry.view` (F3), `entry.openWith`, `viewer.switch` reach the app
  through `ViewerControls` in the command context (`useViewers` in `features/viewers`); they act on
  exactly one file. The file menu lists View and Open with; the phone has them in More.
- Opening a file (`entry.open`: Enter, a double-click, a tap; owner decision 2026-12-22) is
  web-core `commands/open-file.ts`: a file a VFS provider opens on Enter is mounted
  (`BrowseContext.mountFile`), any other opens in its default viewer, and a file no viewer opens
  gets "Open with…", which always offers Download after the viewers. Tap or Enter never downloads.
  `GET /plugins` lists each plugin's VFS providers with their extensions (API 5.3.0), and the
  app's `mountFile` asks `GET /mounts/providers` only for a name one of an enabled plugin's
  providers matches (web-core `mayOpenAsFolder`, from the plugin list the query cache keeps and
  `plugins.changed` refreshes); every other file opens without that request (m6-plan item 17).
- A plugin's own page is a tab too: the kind `page` (web-core `tab-kinds/page/`, drawn by `apps/web/src/tab-kinds/page/`),
  declared in the manifest's `contributes.pages` (capability `frame.tab`; `check_manifest.rs` refuses a command that names
  an undeclared page). A command that names a page never reaches the core: `pluginCommands` runs `openPage`, which adds a
  new tab beside the active one. Its data are the page's id and title,
  the folder, the opener, the files it was opened with and its saved state. The files are never stored; the first saved
  state replaces them. `tab-page.ts` (`features/viewers`) is the one place that says what differs between a viewer's page
  and an own one. `FrameHost` refuses file calls of the slot `tab` with `UNSUPPORTED`. Escape is the page's, Back
  (`page.back`) shows the list and leaves the page open, and the kind has no window of its own (`detached: null`).
- Files dropped on such a page (capability `frame.drop`): `PageView` registers the page's place in `DropZones`, web-core
  `dropAt` answers `hand`, and the items go through `FrameDesk.giveFiles` to the page's `FrameHost` (message `files.dropped`)
  and, by `handFiles`, to the tab's files.
- A view that wants the focus for its page puts it on the page's place (`FrameSlot`), from where it goes into the page once
  that has started. So a menu that closes after the page was opened does not take the focus back to the list.
- Frames live in one layer (ADR-0038): an iframe that is moved in the document loads again, so
  `FrameLayer` (`apps/web/src/features/frames/`), a sibling of the layouts in `AppShell`, draws every page
  with the ui-kit `PluginFrame` and nothing else does (`plugin-frames.test.ts`). Which frames exist is
  web-core `keepFrames` (shown ones, and hidden ones up to `HIDDEN_FRAMES`). A view draws a `FrameSlot`,
  an empty box that tells the `FrameDesk` its rectangle; a hidden frame keeps its last one. A page would swallow a drag
  and would lie over what glides, so whoever needs it calls `useFrameCover`: `"pointer"` while something is dragged or a
  floating panel is open (`FrameCovers`), `"all"` under a drawer, `"hidden"` while the phone's pages glide.
- What a viewer's tab draws is `apps/web/src/tab-kinds/viewer/`: the ui-kit `ViewerFrame`, a region with a header and the
  slot of its page, in its panel or alone in a window of its own (`form`). `useTabPages` says what each page loads and what its calls do. The page is in
  `<iframe sandbox="allow-scripts">`, its URL from `CoreClient.pluginAssetUrl` plus the theme in
  the fragment (contracts `frameThemeFragment`, the `FRAME_THEME_TOKENS` read on the UI root
  through `Platform.themeTokens` when the viewer opens; the URL stays the same afterwards). The
  SDK's head script (`@fdash-app/plugin-sdk/page/fdash-theme.js`, a classic script the page
  references first in its head and ships among its own files, so the page CSP allows it) applies
  them to the page's root before its first paint; the page is shown at once (m6-plan item 17, no
  hiding until `init`). Until that paint the frame shows its own background, `list-bg` like the lists and the SDK's
  `fdash-page.css`, so a panel keeps one colour while a page loads. It is opaque, or fdash's placeholder under it would
  show through and flash. Its frame is named after the file and the viewer, as the focus goes straight into it. The fragment carries only the theme, never the channel's token. The page talks to
  fdash only through `postMessage`: `Platform.connectFrame` (browser: `infrastructure/frame-channel.ts`)
  delivers only messages whose `event.source` is that frame's window, and web-core `FrameHost`
  validates each message (`FrameToHostSchema`), the params and results of each call (`FRAME_RPC`),
  allows file calls only to plugins with `permissions.fs: "read"` and `invokeCommand` (fire and
  forget, `null`, no arguments: M5-8) only for the page's own plugin. A frame's window object
  survives a navigation, so the channel serves only the first document: `FrameHost` takes nothing
  before `ready` and closes on a second `ready`, and `connectFrame` closes on the frame's second
  `load` (M5-7). A navigated document can post before that `load`, so frame protocol 2 binds the
  channel to the first page with a token: `connectFrame` draws 128 random bits per connection
  (`frame-token.ts`, Web Crypto only), `init` carries it, the SDK sends it with every later
  message (`rpc.call`, `key`, `focus.leave`), and `FrameHost` closes on a frame message without
  it. Posts go to target `"*"` (the frame's origin is opaque), so the answer to a call the first
  page made just before navigating can still reach the next document until the second `load`.
  The SDK validates a call's params before posting it (M5-26). `init` carries the theme
  (`FRAME_THEME_TOKENS`), the locale, the file and the keys the app keeps (web-core `pageKeys`: those of the
  tab's kind (Escape, F3 and, with two panels, Tab), and those for tabs, the other panel, the buttons and the jobs). The page lives as long as its tab, so
  `context.changed` tells it a changed language, keys, settings, kind of device or whether it is shown; file content comes from `file.url`
  (`CoreClient.pluginFileUrl`, an absolute capability URL). A viewer's `FrameHost` asks for the
  opened file's URL when it is made, while the frame loads: `init.fileUrl` carries it when it came
  by `ready`, else it answers the page's first `file.url` for that file; either way it is used
  once and later calls reach the core (m6-plan item 17).
- A viewer never waits forever (m6-plan item 16): `useFrameHost` reports a page that has not said
  `ready` within 15 s (`PAGE_START_LIMIT_MS`: its files did not load) and the desk tells `ViewerFrame`, which shows a
  banner with Retry, which loads the page again in a new frame element (files cannot be dropped on it
  meanwhile); the SDK fails a frame
  call fdash has not answered within 20 s (`FRAME_CALL_TIMEOUT_MS`, `IO_ERROR`); and the built-in
  viewers show a failed content read with Retry (a new URL, the read again).
- `@fdash-app/plugin-sdk/web` `connect(window)` is the page's side: it says `ready`, accepts messages
  from the parent window only, keeps the token of the first `init`, validates them, applies the
  theme to the root element, forwards the announced keys and offers `call`, `fileUrl` (its first
  call for the opened file answers with `init.fileUrl` without a message), `onFocus`,
  `onContext` (message `context.changed`: always the whole context, so `FrameHost` reads the settings
  when the app does not know them, sends only the newest and nothing the page knows already; the image viewer follows its size setting),
  `giveBackFocus`, `showing`, `rendition` (capability `frame.renditions`; its first call for
  the opened file answers with `init.rendition` by `preloadedRenditionFits`) and `settings`
  (capability `frame.settings`, frame call `settings.get`: the plugin's settings without secrets,
  read by the host while the page loads) and `saveSettings` (capability `frame.settings.set`, frame call
  `settings.set`, ADR-0052).
- The settings of a plugin with an open page that uses them are a query of `useTabPages`, which `plugin.settings.changed` reloads
  by revision. `pagePluginSettings` (`apps/web/src/features/plugins/`) reads and saves them for the page: one change after the other, to the set of this
  kind of device, on `CONFLICT` once more from the newest. web-core `pageSettings` gives the values that hold on the device and
  `pageSettingsProblem` refuses secret and undeclared fields before anything is sent.
- **View state** (ADR-0038, capability `frame.state`): a viewer's page saves where the user is with the frame
  call `state.save` (`page.saveState`, throttled by the SDK's `StateSaver`, which names the file), any JSON of at most
  `VIEW_STATE_MAX_BYTES`. `checkViewState` (contracts) is the one check, used once by each of the SDK,
  `FrameHost` and the codec of the stored tab; it does not call itself and stops at a depth
  (`CHECKED_JSON_MAX_DEPTH`) and at the size, so nothing a page sends can make it fail. A stored tab whose state
  is refused keeps the tab. `ViewerData.state` holds it, `saveViewState` sets it, and a change of the file or of
  the viewer drops it (`viewer-tabs.ts`). A frame made for the tab hands it over as `init.state`; a page that
  lives on is told nothing. The built-in viewers save: text the number of characters above the first line
  (`text-place.ts`, which reads on up to that place, at most 16 MiB), pdf the page and the zoom, image a chosen
  scale of the image's own size.
- **Tasks of a page** (ADR-0045, capability `frame.tasks`): the frame call `task.start` reaches the shell
  (`usePageTasks`), which posts `startPluginTask` and remembers the tab that asked. The core's use case
  `start_plugin_task` marks the job as quiet; `listedJobs` (web-core `jobs/page-tasks.ts`) is the one place that
  leaves out quiet jobs that ended well, and the core's maintenance removes them ten minutes after their end
  (`JobRepository::ended_page_tasks`), those whose plan is gone too. `ListJobs` limits quiet jobs apart from the
  user's (`FinishedJobs`: 500 own, 100 with something to look at, 100 spent).
  `pageTaskStep` decides when the preview of the plan opens by itself: only while the user is in the page
  (`FrameDesk.hasUser`). The rule that an open preview is not replaced is in `usePlanPreview`; `unasked` marks a
  form or a preview the user did not ask for (ui-kit `Modal`). A page's `invokeCommand` has the same condition. `FrameJobs` (`plugins/frame-jobs.ts`)
  makes the message `job.changed` from all jobs, only those of the page's plugin, only when one changed.
  A job it told as unfinished that a list lacks is asked for by id (`FrameCalls.findJob`); one the core does not have
  ends as `failed`.
- **Data of a page** (ADR-0046, capability `frame.kv`): the frame calls `kv.*` go to the routes under `/plugins/:id/kv`
  and the use case `UsePluginData`, which hands them to the `PluginStore` that serves plugin code, always in the scope
  `user`. `SqlitePluginKvStore` keeps the bytes of each plugin in memory (it is the one writer) for the limit of all
  data of a plugin.
- The page shell is the SDK's (m6 item 18, A1): every page links `page/fdash-page.css` after the
  theme script and builds with `pageViteConfig` (`@fdash-app/plugin-sdk/vite`); the viewers use
  `viewerChrome` (status, note, Retry), `openViewer` (connect, locale, the reading region's name
  and focus) and `fileAccess`, the one rule for content URLs: kept until 30 s before they end, a
  new one asked once on 403 or 410 or a network error past the end, forgotten on any other network
  error, and for elements (`<img>`) asked again once on any failure. The PDF viewer reads through
  it with a pdf.js range transport (`pdf-input.ts`), so an expired URL is renewed mid-document
  and a failed range is asked again on Retry. `tooling/architecture/src/plugin-pages.test.ts`
  checks the pages, their builds and that a plugin's version is in its manifest only.
- The rendition a viewer asks (ADR-0034 amendment 2026-12-23): contracts `rendition-fit.ts`
  (`fittedEdge`, `defaultFittedEdge`, `preloadedRenditionFits`), shared by `FrameHost` (its first
  ask, from `FrameConnection.frameSize()`, with the hints item's `facts` so the core makes the
  smallest rendition when no placeholder is cached, whether or not the `thumbnails` module runs;
  again at the fitted size once the pixel size is known; at most 1024 on a phone only, not in a small panel)
  and the image viewer (its setting `auto`, by the same rule, and the zoom steps 1024, 2048, original).
- A viewer page that steps through its folder (the image viewer's Next and Previous) reports the
  file it shows with the frame call `viewer.showing` (OQ-12): `init.capabilities` tells the page
  whether the host answers it (`FRAME_CALL_CAPABILITIES`; the SDK's `showing` resolves `false`
  without a call on an older fdash), `FrameHost` takes it only from a viewer and only for a file of
  the folder the viewer was opened in, and web-core `followShownFile` changes the file of the viewer's tab (its
  name and the frame's follow, the page stays loaded) and puts the cursor of the tab it came from on it when that tab lists it, so closing the viewer leaves the cursor there.
- `plugins/text-viewer` is the first built-in viewer, a page only (no server entry): see
  decisions-log for its reading and decoding rules.
- `plugins/image-viewer` is a page too: each image is a `Picture` (`src/picture.ts`) drawn in one
  layout box: the ThumbHash placeholder (`src/placeholder.ts`), a rendition sized to the stage,
  the original from a capability URL when zoom needs it or at once when it is not larger
  (`src/sources.ts`); fit and zoom (`src/zoom.ts`), pointer gestures (`src/gestures.ts`: swipe,
  drag, pinch; the picture area has `touch-action: none`), and Next and Previous among the
  folder's images, which it lists itself through `listDirectory` (`src/siblings.ts`), with their
  renditions fetched ahead (`src/rendition-store.ts`, at most three held). fdash's dialog keeps
  the opened file's title (OQ-12).
- `plugins/pdf-viewer` shows PDF documents with pdf.js (`pdfjs-dist`, bundled by Vite). The browser's
  own PDF viewer cannot run there: the page CSP has `default-src 'none'` (no `object-src` or
  `frame-src`) and the page is sandboxed. A sandboxed page cannot start a worker either (its origin
  is opaque), so pdf.js runs its worker code in the page (`globalThis.pdfjsWorker`, a chunk of its
  own), reads the document through the capability URL in ranges, and uses its JavaScript image
  decoders (`useWasm: false`: the CSP compiles no WebAssembly). Its data files (character maps,
  Foxit standard fonts, the decoders) are copied by the build to `dist/ui/pdfjs/` under the names
  pdf.js asks for (`src/pdf-data.ts`, `vite.config.ts`). Each page is a canvas drawn when it scrolls
  into view (`aria-busy` until drawn); no text layer, links or forms yet.

File types and icons (OQ-7):

- The core knows only kinds: root, folder, link, file and other items (`web-core/listing/file-type.ts`
  `entryIcon`, ui-kit `FileIconType`). Formats are file types that plugins declare in the manifest
  (extensions, MIME types, an SVG icon file); the discovery sanitises the icon and `GET /plugins`
  carries it as `iconSvg`. No plugin code runs per row.
- web-core `rowIcon(row, table)` gives a row its kind and, for a file, the type `resolveFileType`
  picks (the user's choice, then the most specific match, a third-party plugin before a built-in
  one); a disabled or failed plugin's types are not in the table, so its files fall back to the
  generic file icon. apps/web reads the table from the shared plugins query (`useFileTypes`) for
  the list and the Info sheet's type title.
- ui-kit `FileTypeIcon` draws a type's icon through `MaskIcon` (also used by `Glyph` for plugin
  command icons): a CSS mask of the SVG as a data URL in the colour of files, never inline markup.
- The built-in `plugins/file-types` is declarative only (manifest and SVG files, no code, no build):
  audio, image, video, text, document and archive, with the icons the list drew before.
