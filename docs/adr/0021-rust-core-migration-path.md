# ADR-0021: A migration path to a Rust core, kept open but not taken

- **Status:** Accepted (decided under owner delegation, 2026-12-22)
- **Date:** 2026-12-20

## Context

The core (domain, application, contracts, adapters-node, job-runtime, server, worker, plugin host) is
TypeScript on Node: about 15,100 production lines and 11,400 test lines at the end of M4. The owner
expects that fdash may need fewer resources in the future (a small NAS, many worker and plugin
processes, CPU-heavy jobs such as hashing, archives, thumbnails and indexing). Each Node process costs
roughly 50 to 80 MB at rest; CPU-heavy work is slower than in native code. The owner does not want a
rewrite now, but wants the option kept open and cheap.

Rough estimate (±50 %, the core still grows in M5 to M7):

| Step           | Scope                                                                                              | Effort (human) |
| -------------- | -------------------------------------------------------------------------------------------------- | -------------- |
| 1. Rust worker | job-runtime and the file operations it uses (copy, move, delete, hash; later archives, thumbnails) | 1 to 2 weeks   |
| 2. Rust core   | domain, application, adapters, HTTP/WS server; unit tests rewritten                                | 4 to 8 weeks   |

## Decision

Do not rewrite now. No step of a Rust rewrite (worker or core), and no spike or prototype of one, starts
without the owner's explicit approval of that step. Keep the following properties so that a rewrite, if ever needed, replaces
processes behind existing contracts instead of changing the rest of the system:

1. **Language-neutral wire formats.** HTTP, WebSocket, worker IPC and plugin RPC stay plain JSON plus
   binary streams (ADR-0014), defined as zod schemas that convert losslessly to JSON Schema
   (`json-schema.test.ts`). No Node-specific encodings (Buffer JSON, Date objects, class instances) on
   the wire. Rust types can then be generated from the JSON Schema.
2. **Black-box end-to-end tests.** Playwright specs drive the UI and HTTP only, through page objects;
   they never reach into server internals. They are the safety net that behaviour did not change.
3. **Portable stored formats.** SQLite rows and JSON state files keep `schemaVersion` and documented
   shapes (ADR-0018), with no Node-only serialisation, so a Rust core reads the same data.
4. **Process boundaries stay the seams.** The worker is replaceable on its own (step 1). JavaScript
   plugins keep a Node plugin host even under a Rust core; WebAssembly plugins (OQ-6, decided at the
   start of M5) would run unchanged in a Rust host.
5. **Paths stay structured** (ADR-0004), with invalid UTF-8 names reversible, which maps to `OsString`.

The order, if the rewrite happens: the worker first (most CPU and disk load, smallest scope), then
the core. The web client, plugins, plugin host and e2e suite stay unchanged.

## Alternatives considered

- **Rewrite the core in Rust now.** Lower resource use from the start, but delays the product by
  weeks while the needs are unproven, and the core is still changing quickly.
- **Native addons for hot spots (N-API in Rust).** Speeds up single functions without a rewrite, but
  adds native builds to the Node processes and does not reduce the per-process memory; plugin code
  must never load native addons anyway. Still possible as a smaller step before step 1.
- **Do nothing explicit.** The properties above hold today mostly by accident; without a record a
  later change could tie a wire format or a test to Node and make the option expensive.

## Consequences

- Reviews check the five properties above (added to `docs/progress/review-checklist.md`); a change
  that breaks one needs its own ADR.
- No cost now beyond that discipline. If resource use becomes a problem, measure first (memory per
  process, job throughput) and start with step 1.
