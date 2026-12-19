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
