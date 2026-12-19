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
- **Recommendation:** A, confidence medium-high. Best done before M1 adds the read routes.
- **Default without an answer:** B (current structure) stays; work on other items continues.
- **Cost of change later:** grows with the number of routes: low now (3 routes), around a day of
  mechanical moves after M3.
