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
