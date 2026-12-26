# Open questions

Questions that need the owner's decision. Each lists what it is about, the options, a
recommendation with confidence, the default used if unanswered, and how hard it is to change later.

## OQ-1: HTTP route layer: own contract-driven `registerRoute` or `fastify-type-provider-zod`?

- **What and why:** Brief section 3 names `fastify-type-provider-zod`. I implemented a small own layer
  (ADR-0008) instead, which departs from the brief's stack table, so the owner must decide.
- **Options:**
  - A. Keep `registerRoute` (about 150 lines). Pros: routes come straight from the shared contract
    table, the response is validated with the same schema the client uses, no extra dependency.
    Cons: own code to maintain.
  - B. Switch to `fastify-type-provider-zod` 7. Pros: as the brief says, a known library. Cons:
    requires `@fastify/swagger` as a peer, duplicates the contract table in route options.
- **Recommendation:** A, confidence medium-high.
- **Default without an answer:** A stays; the brief's stack table is updated when the owner confirms.
- **Cost of change later:** low, one file (`apps/server/src/transport/http/register-route.ts`).
- **Decided 2026-12-20 (owner delegation):** A (own route layer, ADR-0008).

## OQ-2: Build Node packages with `tsc -b` or tsup?

- **What and why:** Brief section 3 names tsup for packages, workers and plugins. I emit `dist/` with
  `tsc -b` (ADR-0009), which departs from the brief's stack table.
- **Options:**
  - A. `tsc -b` only. Pros: one compiler and configuration (already used for type checking),
    declarations included, no bundling needed for Node code in a container. Cons: no single-file
    bundle; compiled tests also land in `dist`.
  - B. tsup. Pros: as the brief says, bundled output. Cons: a second build configuration; I could not
    verify tsup's current maintenance status.
- **Recommendation:** A for packages and apps; decide plugin bundling in M5. Confidence medium-high.
- **Default without an answer:** A stays.
- **Cost of change later:** low, only build scripts change.
- **Decided 2026-12-20 (owner delegation):** A (`tsc -b`, ADR-0009); plugin bundling is decided in M5.

## OQ-3: Where does the transport-neutral core API live (review finding F-01)?

- **What and why:** `createCore` and the request handling that is not HTTP-specific (validation
  against contracts, identity resolution, DTO mapping, response validation) live in `apps/server`.
  A future Electron app must not import another app, so it would duplicate this for about 28 routes.
  The fix adds a package, which changes the layout and dependency table of brief section 4 (a hard
  constraint), so it is the owner's decision.
- **Options:**
  - A. New package `packages/core-api` (may import `domain`, `application`, `contracts`) with
    `createCore`, a dispatcher keyed by route name (`handle(routeName, input, requestMeta)`) and the
    DTO mappers; `apps/server` keeps only Fastify glue (headers, CSRF, status codes, streaming), and
    a desktop app adds an IPC transport over the same dispatcher. Pros: one validation and mapping
    path for every transport; the desktop scenario becomes adapter-only. Cons: one more package and
    a brief change.
  - B. Keep it in `apps/server`; the desktop app runs the same HTTP server on localhost and the
    renderer uses `HttpCoreClient`. Pros: no change. Cons: a local port in the desktop app (CSRF and
    exposure concerns), `IpcCoreClient` from brief 14 would not be used.
  - C. Move it into `adapters-node`. Pros: no new package. Cons: mixes transport logic into the Node
    adapters; the dependency rules get muddier.
- **Also affected:** the desktop restart path (`ApplicationLifecycle` wiring) and the restart and
  `holdReason` mapping would stay in the HTTP transport under B.
- **Recommendation:** A, confidence medium-high. Best done before M1 adds handlers.
- **Default without an answer:** B (current structure) stays; work on other items continues.
- **Cost of change later:** grows with the number of route handlers: low now (3 handlers, while
  `routes.ts` already declares the M1 to M3 and restart contracts), around a day of mechanical moves
  after M3.

- **Decided (owner 2026-12-22): A.** New package `packages/core-api`; brief section 4 updated when it lands.
- **Implemented (2026-12-22):** `packages/core-api` (`createCore`, `createCoreApi`, handlers keyed by
  route name, stream routes, event protocol, DTO mapping, error bodies); `apps/server` keeps the
  Fastify glue. The wire codecs moved into `core-api` too (STATUS C-121). Brief 4 and 4.1 updated.

## OQ-4: Install confirmation in the plugin API (recheck finding N-03)

- **What and why:** brief 8.4 and `PluginPackageManager` install in two steps (stage and show the
  requested permissions, then the owner confirms), but brief 9 lists a single `POST /plugins`.
  Changing the API table changes the brief.
- **Options:**
  - A. `POST /plugins` (upload) answers `{ token, pluginId, version, permissions }`; a second call
    `POST /plugins/staged/:token/confirm` commits it to the pending area. Pros: matches the port and
    the permission dialog; the server never keeps an unconfirmed package beyond a short expiry.
    Cons: two calls.
  - B. Single `POST /plugins` with the confirmed permissions in the request (the client reads the
    manifest locally first). Pros: one call. Cons: the client must unpack the archive; the server
    still has to verify the permissions match.
- **Recommendation:** A, confidence high.
- **Default without an answer:** A is drafted in contracts in M5; nothing before M5 depends on it.
- **Cost of change later:** low until M5.
- **Decided 2026-12-20 (owner delegation):** A (two calls: stage, then confirm), drafted in M5.

## OQ-5: Interrupted plugin tasks across a plugin upgrade or removal (recheck finding N-04)

- **What and why:** "Restart now" marks running jobs `interrupted` and resumable, but the same
  restart may upgrade or remove the plugin whose task was interrupted. Brief 8.4 does not say what
  happens to those tasks.
- **Options:**
  - A. Store `pluginVersion` on plugin task jobs; at startup a task whose plugin was removed becomes
    `failed` ("plugin removed"), and one whose plugin version changed stays `interrupted` but resumes
    only from the start (plugin tasks have no step checkpoints). Pros: never runs old state with new
    code. Cons: a long task restarts.
  - B. Resume regardless of version. Pros: simple. Cons: new code with state from the old version.
- **Recommendation:** A, confidence high.
- **Default without an answer:** A, implemented with plugin tasks in M5 (`pluginVersion` is added to
  the job model then).
- **Cost of change later:** low until M5.
- **Decided 2026-12-20 (owner delegation):** A (store `pluginVersion`; removed plugin fails the task, changed version restarts it), implemented in M5.

## OQ-6: Plugin server code as WebAssembly components next to JavaScript

- **What and why:** The brief (section 8) has plugin server code in JavaScript/TypeScript through the
  SDK. WebAssembly components would let plugins be written in any language, give a capability-based
  sandbox, let several plugins share one process, and keep plugins unchanged if the core ever moves
  to Rust (ADR-0021). Changing the plugin format later is a breaking change for every plugin, so it is
  decided before plugins exist (M5).
- **Options:**
  - A. JavaScript only (brief as written). Pros: simplest for authors and for M5. Cons: one language;
    a later Wasm format is a breaking change or a second SDK added afterwards.
  - B. Both formats behind one interface: the plugin API is defined once (WIT, generated from or
    together with the `@fdash-app/contracts` plugin RPC schemas); the TypeScript SDK is generated from it;
    the manifest names the runtime (`js` runs natively in the Node plugin host, `wasm` runs as a
    component); both pass the same data-driven contract tests. Pros: any language, stronger sandbox,
    Rust-ready. Cons: M5 grows (estimate 1 to 2 weeks), Wasm debugging is weaker.
  - C. Wasm only. Cons: JavaScript authors must compile to Wasm (larger plugins, slower start).
- **Mitigations for B:** JavaScript authors never need Wasm; the interface is message based (the
  plugin receives a message and returns messages, the host does all waiting and I/O), so it needs no
  async inside Wasm; the SDK ships a local harness with a fake VFS and a message log.
- **Spike at the start of M5 (1 to 2 days), measuring:** message-based calls and file streaming from a
  Wasm component in the Node plugin host; size, start time and memory of a Rust plugin and of a
  JavaScript plugin compiled to Wasm; generating the TypeScript SDK and WIT from one definition.
- **Recommendation:** B, confidence medium, confirmed or changed by the spike data.
- **Default without an answer:** B, decided with the spike data at the start of M5.
- **Cost of change later:** low until M5, high once plugins exist.
- **Owner direction 2026-12-20:** agrees with B (both formats, TypeScript SDK generated) and with the
  mitigations; the final decision is made at the start of M5 from the spike's measurements. Until then
  the brief stays as written.
- **Spike result 2026-12-21** ([m5-spike-oq6.md](m5-spike-oq6.md)): B confirmed with JavaScript plugins
  running natively (JavaScript compiled to Wasm is about 100 times slower on byte work and 1.5 to 11 MB
  per plugin), Rust components through `jco transpile` in the same sandbox process (start and memory
  as JavaScript, hashing at 60 % of `node:crypto`), one WIT definition with TypeScript types (`jco
  types`) and transport zod schemas generated from it, and a coarse message-based API. Owner decides.

- **Decided 2026-12-21 (owner direction and spike data):** B with WIT as the single source of truth; TypeScript SDK and transport zod schemas generated; JavaScript host first, Wasm loader second; JS is never compiled to Wasm (decisions log 2026-12-21).
- **Built 2026-12-22 (m5-plan item 24, ADR-0037):** the Wasm loader in the plugin process; a Rust
  test plugin passes the same plugin host and sandbox process tests as the JavaScript one.

## OQ-7: File types and icons contributed by plugins

- **What and why:** The list shows a type icon per row (owner reference: Total Commander, MiXplorer).
  Today `web-core/listing/file-type.ts` maps extensions to built-in icons. The owner wants plugins to
  register their own icons, with the core distinguishing only what it knows.
- **Decision direction (owner agreed 2026-12-20):**
  - The core distinguishes only folder, file, symlink, broken symlink and "inside a mounted file"
    (a file a plugin VFS provider opened as a folder). It knows nothing about archives or formats.
  - **File types are a plugin capability of their own**, separate from viewers: a plugin declares a
    type id (e.g. `text`, `archive`), its extensions and MIME types, its icon and optional badge.
    Viewers and editors declare which type ids they open, so several handlers can share a type and
    disabling a viewer never removes an icon.
  - **Capabilities combine freely:** a plugin may contribute any mix of file types with icons,
    viewers/readers, VFS providers (e.g. opening a zip as a folder), commands and other M5
    capabilities, or none of some; each is declared separately in the manifest (ADR-0020).
  - **Declarative only:** types and icons come from the manifest (rules plus SVG files), resolved by
    a pure web-core function; no plugin code runs per row. Icons render as an image or CSS mask,
    never inline SVG, so they cannot run scripts, and a mask follows the theme colour.
  - **Precedence:** user setting, then plugins, then the built-in "File types" plugin; a failed or
    disabled plugin falls back to the generic file icon.
  - A built-in "File types" plugin replaces today's `file-type.ts` mapping in M5; the core keeps only
    the generic icons.
- **Recommendation:** as above, confidence medium-high.
- **Default without an answer:** as above, implemented in M5 (decided together with OQ-6).
- **Cost of change later:** low until M5, medium once third-party plugins exist.
- **Built 2026-12-22 (m5-plan item 17):** as above, with the built-in `plugins/file-types`; the
  user's choice is resolved but not yet stored or edited (OQ-11).

## OQ-8: The right-button setting as a feature module (ADR-0031)

- **What and why:** ADR-0031 lists the right-button setting as a feature. It is a field of the
  stored device settings (`DeviceSettings.rightButton`, schema version 5, decoded in
  `web-core/layout/device-settings.ts`), a branch of the core's pointer policy
  (`rightPressOpensMenu` in `listing/pointer-policy.ts`, read through `mouseSettings`) and a select
  in the settings dialog. A module has no generic way yet to keep a value per device, to add a field
  to the settings dialog's draft, or to change the pointer policy, so moving it needs three new
  extension points. The other features of the 2026-12-22 batch moved without new storage.
- **Options:**
  - A. Generic module device settings: `DeviceSettings.modules: Record<moduleId, unknown>`
    (schema version 6, older versions read as empty; no migration needed before v1), each module
    decoding its own part; a settings dialog slot (`deviceSettingsSection({ value, onChange })`)
    that joins the dialog's draft; a web-core contribution `mouseSettings(stored) =>
    Partial<MouseSettings>` merged into `mouseSettings`. Pros: the setting and its UI live in one
    module; later device-level features get the same path. Cons: three extension points for one
    select; the pointer policy keeps the `rightButton` branch (only its value comes from a module).
  - B. Keep it core: it changes how a core interaction (the right button in a list) behaves and has
    no code of its own beyond one condition. Amend ADR-0031's split.
- **Recommendation:** B, confidence medium: the setting is a parameter of the core pointer policy
  rather than behaviour on top of core APIs, and option A adds more generic surface than it removes.
  If more per-device feature settings come, A becomes worth it.
- **Default without an answer:** B (nothing changes); listed in STATUS "To confirm afterwards".
- **Cost of change later:** medium for A (stored shape, dialog, policy), none for B.
- **Decided 2026-12-22 (owner):** B. The right-button setting stays core; ADR-0031 amended.

## OQ-9: The share target as a feature module (ADR-0031)

- **What and why:** ADR-0031 lists the PWA share target as a feature. Its parts: the manifest's
  `share_target` (`apps/web/public/manifest.webmanifest`, a static file), the service worker route
  that stores posted files (`infrastructure/service-worker/sw-routing.ts`), the browser adapter
  `infrastructure/shared-files.ts` (`Platform.sharedFiles`) and the app part
  `features/share/use-share-target.ts` (asks for a folder, uploads). Only the app part can move
  into `apps/web/src/modules/share-target/` with the existing slots (it needs the platform's
  `sharedFiles`, the folder picker and the upload path through the host). Switched off, the
  manifest would still offer fdash as a share target and the service worker would keep the files
  nobody takes, which breaks "switched off contributes nothing".
- **Options:**
  - A. Move the app part into a module (host gains `sharedFiles`, `askFolder` and `upload`); the
    manifest's `share_target` is generated at build time from the web-core registry flag (Vite
    plugin writes the manifest), and the service worker route stays core infrastructure but only
    answers when the manifest declares it. Pros: the feature switches off completely. Cons: the
    static manifest becomes generated; build reads the registry.
  - B. Move only the app part; document that the manifest entry and service worker route are core
    infrastructure that stays. Pros: small. Cons: off leaves a dead share target.
  - C. Keep it core and amend ADR-0031.
- **Recommendation:** A, confidence medium: it is the only option where the flag does what the
  rule says; the generated manifest is one Vite plugin.
- **Default without an answer:** unchanged (the feature stays where it is) until the owner picks.
- **Cost of change later:** low for B or C, medium for A.
- **Decided 2026-12-22 (owner):** A. The share target becomes a module; the manifest's `share_target` is generated at build time from the registry flag.
- **Implemented 2026-12-22:** modules `share-target` in web-core and apps/web (C-118). The manifest
  is generated at build time from the registry (`generateWebManifest`, Vite plugin
  `fdash-web-manifest`); the service worker is built with the generated manifest's share route,
  so without the module it has none. `pnpm check:module-removal share-target` passes.

## OQ-10: Zip downloads deflate already compressed files

- **What and why:** a folder download through the zip plugin's `pack` deflates every file
  (ADR-0033, "Measured throughput"): 31 MiB/s on incompressible data on the development machine,
  against about 260 MiB/s for the streams alone. Photos and videos, the usual content, are already
  compressed, so deflate costs time and gains nothing. The fix belongs to the zip plugin, not the
  core.
- **Options:**
  - A. The zip plugin stores entries whose extension names a compressed type (jpg, png, mp4, mkv,
    zip, ...). Pros: simple, near store-mode speed for media folders. Cons: a list to keep.
  - B. The plugin deflates a first block and stores the entry when it does not shrink. Pros: no
    list, catches every incompressible file. Cons: the entry's method must be decided before its
    data is written, so the first block is held back; a little more code.
  - C. Keep deflating everything.
- **Recommendation:** A, confidence medium; B later if users download unusual formats.
- **Default without an answer:** C (unchanged plugin).
- **Cost of change later:** low (the zip plugin only; no contract changes).
- **Decided 2026-12-22 (owner delegation, obvious case):** A. archive-zip 1.3.1 stores entries
  whose extension names an already compressed format (`plugins/archive-zip/src/zip/precompressed.ts`);
  B stays possible if users download unusual formats.

## OQ-11: Where the user chooses a file type when plugins disagree (OQ-7)

- **What and why:** OQ-7 puts the user's choice first when resolving a file type, and web-core
  `resolveFileType` already takes it (extension to type id). Nothing stores or edits that choice
  yet: with the built-in "File types" plugin alone there is never a choice to make, and a stored
  setting needs a contract change (`UserSettingsDto`, stored settings format 4). Once a second
  plugin declares types for the same extensions, the user needs a way to pick.
- **Options:**
  - A. A user setting `fileTypeChoices` (extension to type id), edited from the Info sheet's Type
    row ("Change…", listing the types of every enabled plugin that matches the file, like "Open
    with…" for viewers). Pros: chosen where the type is seen; mirrors `defaultViewers`. Cons: a
    contract and stored format change; one more dialog.
  - B. The same setting edited on the plugins page (per plugin: "Use its file types first").
    Pros: one switch per plugin. Cons: coarse, cannot mix types of two plugins.
  - C. No user choice: third-party plugins always win over the built-in one, ties by plugin id.
- **Recommendation:** A, confidence medium; build it when the first third-party file type plugin
  appears (Shelve may be one).
- **Default without an answer:** C for now (what `resolveFileType` does without a choice); the
  resolver keeps the parameter, so A adds only storage and UI.
- **Cost of change later:** low (a settings field with a migration and one dialog; no plugin
  contract change).
- **Decided 2026-12-22 (owner):** deferred until a second plugin declares file types (third-party plugins win until then). Instead, a read-only overview of what the system has: file types with their extensions and MIME types, icon, providing plugin, the viewers that open them (default marked) and download formats. Implemented 2026-12-22: Settings, "File types…" (web-core `fileTypesOverview`, ui-kit `InfoCard`, module extension point `fileTypesSection`).

## OQ-12: A viewer page that moves to another file (image viewer Next and Previous)

- **What and why:** the built-in image viewer steps through the folder's images itself (it lists
  the folder with `listDirectory` and reads each image through `file.url`). The frame protocol has
  no way for a page to tell fdash which file it shows now, so the viewer dialog keeps the opened
  file's name as its title, and the panel's cursor stays on that file when the viewer closes. The
  page shows the current name and position in its own header.
- **Options:**
  - A. A frame RPC `viewer.showing { path }` (frame protocol 1, additive, capability `frame.v1`
    unchanged or a new `frame.v1.showing`): the host checks the path is in the shown file's folder,
    updates the dialog's title and, on close, puts the cursor on that file. Pros: the app and the
    page agree; the cursor follows as in Total Commander's Lister. Cons: a contract change and the
    viewer overlay must change the shown file without reloading the page.
  - B. fdash drives Next and Previous (keys in the app, `file.show` to the page). Pros: the
    order is the panel's own sort. Cons: every viewer must handle `file.show`; the keys must be
    forwarded from the page.
  - C. Leave it: the page's header names the file.
- **Recommendation:** A, confidence medium.
- **Default without an answer:** C (no contract change).
- **Cost of change later:** low (an additive frame RPC and the overlay's state).
- **Decided 2026-12-22 (owner):** A. An additive frame call by which a viewer reports the file it shows; fdash updates the dialog title and the panel cursor. Implemented 2026-12-22: frame call `viewer.showing`, capability `frame.viewer.showing`, SDK 0.4.0, image-viewer 1.1.0 (STATUS C-117).

## OQ-13: The deployment in the plugin runtime (brief 14.1 item 7)

- **What and why:** brief 14.1 item 7 promises plugins `ctx.platform`:
  `{ host: "server" | "desktop", capabilities: { openWithSystem, revealInOs, ... } }`, and item 9
  asks the contract tests to run every built-in plugin in both configurations. So far `host` and
  the platform capabilities exist only as when clause keys (`WHEN_CONTEXT_KEYS`, computed by
  web-core); the runtime interface's `host-hello` (WIT `fdash:plugin@0.3.0`) carries no platform,
  and the SDK offers no `ctx.platform`. The contract tests of m5-plan item 20 therefore prove only
  that built-in plugins answer both deployments alike and that no built-in when clause depends on
  the deployment (`docs/testing.md` "Plugin contract tests").
- **Options:**
  - A. Add `platform: { host, capabilities }` to `host-hello` (an optional field, WIT 0.4.0, a new
    capability name `platform`) and `ctx.platform` to the SDK (a minor version); the server always
    sends `host: "server"` with every capability false; the contract tests then run each plugin
    with both values.
  - B. Wait for the desktop work (ADR-0006, Electron spike) and add it with the first desktop-only
    feature.
- **Recommendation:** B, confidence medium: no plugin needs it yet, and the desktop host decides
  which capabilities exist; the when clause keys already hide desktop-only commands on the web.
- **Default without an answer:** B (nothing changes now).
- **Cost of change later:** low (an additive field and capability; plugins that ignore it keep
  working).
- **Decided 2026-12-22 (owner delegation, recommendation kept):** B, wait for the desktop work.
- **Note 2026-12-23 (M6-11):** desktop-v0.1.0 ships without `ctx.platform`: no plugin needs a
  desktop-only capability yet. Deferred past desktop-v0.1.0 to the first desktop-only plugin feature.

## OQ-14: The 30 s backoff step after a plugin host crash (review M5-22)

- **What and why:** brief 8.10 says "restart with backoff (1 s, 5 s, 30 s). Three crashes within
  10 minutes disable the plugin". The third failure disables the plugin, so the 30 s delay is never
  used (`crash-policy.ts`, `DEFAULT_CRASH_POLICY`). The code follows the brief literally.
- **Options:**
  - A. Reword the brief: two restarts (after 1 s and 5 s), the third failure within 10 minutes
    disables the plugin; drop the 30 s entry from the default policy.
  - B. Disable from the fourth failure, so the 30 s step applies once.
  - C. Leave both as they are (the 30 s entry documented as unreachable with the defaults).
- **Recommendation:** A, confidence medium-high: the behaviour users see today stays, and the
  brief then says what happens.
- **Default without an answer:** C (no behaviour change; the policy comment says so).
- **Cost of change later:** low (one constant and one brief sentence).

- **Decided (owner delegation 2026-12-22): A.** Two restarts (1 s, 5 s), the third failure disables; brief 8.10 reworded.

## OQ-15: `partialFile` and `outputDone` in the worker protocol (review M5-15)

- **What and why:** brief 7.3 (and 5.3) lists the worker messages `partialFile` and `outputDone` for plugin
  operation outputs. The implementation (STATUS C-70) gives each output its partial file through
  `stepStarted` and renames it into place when complete, so a kill never deletes a finished output
  and nothing sends either message; the supervisor refuses them as protocol errors. They are marked
  reserved in `worker-protocol.ts` and the `WorkerPool` port.
- **Options:**
  - A. Remove both messages (worker protocol bump) and reword the brief's protocol list and
    sections on plugin operation outputs after C-70.
  - B. Keep them reserved as now; remove them at the v1 protocol baseline.
- **Recommendation:** A, confidence medium: dead protocol surface misleads the next implementer
  (the review found architecture.md describing `outputDone` as in use).
- **Default without an answer:** B (no protocol change).
- **Cost of change later:** low (two schema entries, two handlers, one protocol version).

- **Decided (owner delegation 2026-12-22): A.** Both messages removed, worker protocol 8.

## OQ-16: A retry keeps the conflict policy the user chose

- **What and why:** brief 5.4 (owner decision 2026-12-21) turns the policies `ask` and `rename` into `skip`
  in a retry, so that items the failed run had finished are not asked about or copied twice. A retry
  now has the records of every step the failed job began or ended and never repeats an ended one, so
  that reason is mostly gone. The cost of `skip` stays: a file the failed job had not reached is left
  out when its name is taken, where the user had chosen a numbered name or to be asked.
- **Options:**
  - A. A retry keeps the policy of the failed job; brief 5.4 is reworded.
  - B. As now: `ask` and `rename` become `skip`; skipped items are counted and never deleted later.
- **Recommendation:** A, confidence medium-high: it does what the user chose. A step that was begun and
  cannot be proven would get a numbered name or a question, never a loss.
- **Default without an answer:** B (the brief as it is).
- **Cost of change later:** low (one domain function, its tests and one brief sentence).

- **Decided (owner 2026-12-24): A.** A retry keeps the policy; brief 5.4 reworded. Three cases in which an item
  finished on disk is numbered or asked about again are known limits
  ([file-jobs.md](../architecture/file-jobs.md)).

## OQ-17: Folder watching, which nothing implements

- **What and why:** brief 9 specifies `watch`, `unwatch` and `fs.changed`, so that open tabs follow changes made
  outside fdash. Neither core implements the `FileWatcher` port: both accept `watch` and `unwatch` and do nothing,
  neither publishes `fs.changed`, and the web app neither sends nor reads any of them. Listings are reloaded
  when a job ends and after a `resync`. The `event` message to plugin pages (`fs.changed`,
  `selection.changed`) is never sent either.
- **Options:**
  - A. Remove the messages, the core event, the port and its fakes from contracts, both cores and the
    conformance suite, and take them out of the brief until watching is built.
  - B. Keep the reserved contract; build watching after the release, in the Rust core only.
  - C. Build it before the release.
- **Recommendation:** A, confidence medium: unused protocol misleads, as in OQ-15, and the shape of a watcher
  for large folders is open (review G32). A client that meets an unknown event skips it, so adding it later is easy.
- **Default without an answer:** B (nothing changes).
- **Cost of change later:** low for A now or later; medium for building it.
- **Decided 2026-12-24: A.** The messages, the core event, the port and its fakes are gone (API 6.0.0). Listings are
  reloaded after jobs, on reconnect and when the window gets focus. Real watching can come back later as
  a feature of its own. The frame message `event` keeps `selection.changed`, which is not about watching.
- **Decided 2026-12-25 (owner):** the frame message `event` goes too, as fdash never sent `selection.changed`. With it go the
  other parts of the plugin API that fdash never used: the frame message `file.show` with the SDK's `page.onFile`, and the
  functions `events.deliver` and `settings-validation.validate` of the WIT (ADR-0023 amendment).

## OQ-18: Overwrites that Windows refuses at random

- **What and why:** on Windows the rename that puts a new file over the old one is rarely refused with error 5
  (access denied). The step fails with `PERMISSION_DENIED`; the old file stays as it was. Measured on
  2026-12-24 on NTFS (Windows 11) by overwriting one small file again and again:
  - 6 refusals in about 11 minutes, roughly one in tens of thousands of overwrites.
  - Two of them still lasted after 20 seconds of tries with pauses, when the measurement stopped.
  - Windows named only `System` (process 4) as a user of the old file. The file was not read-only and
    could be opened to be deleted.
  - In the one case where it was tried, all five forms of a replacing rename were refused, but moving the old
    file aside and the new one into the free name worked at once.
  - The cause is not proven. It is not a program that holds the file without sharing it: that gives error 32,
    which is tried again (ADR-0040, 20). The Node core has no answer to it either.
- **Options:**
  - A. Report the error, as now. Replacing stays one step; the user can retry the job.
  - B. After error 5 on a file that is not read-only, move the old file aside, put the new one in its place and
    remove the old one. A crash in between leaves the name empty and the old content under a temporary
    name, and the old file cannot go back when another program takes the name meanwhile. No cleanup may
    remove that temporary file.
- **Recommendation:** of the agent that measured: B with those safeguards, because the gap opens only where the
  overwrite would fail otherwise. The coordinating agent prefers A: the failure is rare and honest, and B gives up
  the promise that a file is replaced in one step. Confidence low: nothing shows how often it happens
  outside this measurement.
- **Default without an answer:** A.
- **Cost of change later:** low to medium: one place (`Located::rename`), plus the cleanup of partial files and tests
  that end a worker between the renames.

## OQ-19: Settings that a device may override

- **What and why:** settings are the same on all devices, except the device settings of the app, which are a separate list. Where a phone needs
  another value, a plugin declares two fields: the image viewer has a size for small and one for large screens, and word wrap of the text viewer
  will have two as well. The owner finds the pairs odd (2026-12-25) and asks whether any setting could be overridden on a device instead.
- **Options:**
  - A. Pairs of fields, as now. Nothing new, but each plugin invents its own, the plugins page shows everything twice, and two computers cannot differ.
  - B. Any setting has one value for all devices, and a device may override it ("Only on this device", with a way back to the common value). The app keeps the
    overrides on the device and gives pages the value that holds there. Server code of a plugin does not know them.
  - D. As B, but the server keeps the overrides (idea of the owner): each browser or desktop app makes a random id at its first start, keeps it and sends it with
    every request; the server knows the device by it, with a name ("Chrome on Windows") that can be changed. Server code of a plugin then gets the value that holds
    for the device that asked, and a job keeps the device that started it. Work that nobody's device started uses the common value. To solve: a browser whose data are
    deleted, or a private window, is a new device, so devices need a list with a way to forget them, and copying the settings of another one; the id
    is no proof of who asks, so no right may depend on it; a plugin host that serves several devices must get the values with each call and not once
    at its start; secrets cannot be overridden; what a viewer's own button changes; whether today's device settings become the same thing.
  - C. Values for kinds of devices (phone, computer) for every setting, kept on the server. No storage on the device, but again two values, and two computers cannot differ.
  - E. As D, but the overrides belong to a named **profile** ("Phone", "Computer") and not to one device (idea of the owner). Several browsers and devices can
    use one profile, and a change shows on all of them. A browser keeps only which profile it uses. A new one, or one whose data were deleted, uses the common
    values until the user picks a profile from the list. So devices need no list of their own and nothing has to be copied. To solve: what the first
    override in a browser without a profile does (ask for a name, offer the existing ones); deleting a profile that is in use; whether a new phone is offered
    a fitting profile. With users later, a profile belongs to its user. The rest is as in D.
  - F. One field, two possible values: a setting for which it makes sense is marked in its declaration, has one value, and may have another one for small
    screens ("Different on small screens"). The server keeps both; the page or call says which kind of screen asks, found out by one rule for the app and all
    plugins. No ids, no profiles, nothing to pick: a new browser, or one whose data were deleted, is right at once. A viewer's button changes the value that
    holds on this screen. Two computers cannot differ. The stored form is the common values and a named set of what differs ("small"), so profiles (E) can
    be added later as more names.
  - G. As F, but for every setting and without marks: one switch "Everywhere | Phone" in Settings. Phone has the values of Everywhere until one is changed there. What
    cannot differ (secrets, plugins being on or off) is not shown as a setting.
- **Recommendation:** G, overtaking F: the owner does not want exceptions that a user has to understand (2026-12-25). Designed in ADR-0053 (`Accepted`) and
  [settings-plan.md](settings-plan.md). E stays possible, as the stored form is a named set.
- **Default without an answer:** G is built as designed.
- **Cost of change later:** low before 1.0. After 1.0 it needs a migration.
