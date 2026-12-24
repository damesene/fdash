# ADR-0021: A migration path to a Rust core, kept open but not taken

- **Status:** Accepted (decided under owner delegation, 2026-12-22); the rewrite was approved on
  2026-12-24 and replaces the Node core, see the last two amendments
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
- The measurement exists (2026-12-23): `pnpm bench:core` drives a core only through the contracts
  and samples the PSS and CPU of all its processes, so the same suite runs against a Rust core
  started with `--command` ([docs/benchmarks.md](../benchmarks.md)); the Node baseline is in
  `docs/benchmarks/` and `docs/progress/m6-performance.md`.

## Amendment 2026-12-23: plugin code under a Rust core (owner discussion, nothing started)

If the core is ever rewritten, JavaScript plugins keep working this way, in this order:

1. **First:** the existing Node plugin host stays a separate process behind `MessageTransport`; no
   plugin changes. Node then remains in the image only for the plugin host.
2. **Target:** JavaScript plugins become WebAssembly components at the plugin's own build. The
   SDK and `templates/plugin` build turns the bundled TypeScript into `dist/server.wasm` against the
   same WIT (ComponentizeJS or a successor), so authors keep writing TypeScript and the core runs
   one Wasm runtime for every plugin. Compute-heavy plugins (renditions) are written in Rust
   instead, since Wasm cannot host the wasm-vips build.
3. **Rejected by the owner:** the core compiling JavaScript plugins to components at install time.
   It would ship a compiler and a JavaScript engine in the core (today's tools need Node), surface
   build errors to users instead of authors, and run code the author never tested. Old JavaScript
   plugins are bridged by option 1 instead.

Also considered: embedding V8 through `deno_core` in a Rust plugin host (fast, but V8 in the image,
an often changing API and no stronger isolation than a process), QuickJS (small, no JIT, no
WebAssembly) and Boa (not mature enough).

## Amendment 2026-12-24: the owner approved the rewrite

"Do not rewrite now" and "the worker first, then the core" no longer hold. The five properties above
stay, and so does the amendment of 2026-12-23 about plugin code.

**Scope.** The complete core is written in Rust, job workers included: domain, application,
contracts, core API, adapters, job runtime, HTTP and WebSocket server. Layers, ports, contracts and
process boundaries are those of the Node core, one crate per layer. Differences are in
[ADR-0040](0040-differences-of-the-rust-core.md), the plan in
[docs/progress/rust-plan.md](../progress/rust-plan.md).

**What stays as it is.**

- Node runs the plugin hosts and plugin sandboxes: today's `apps/plugin-host`, unchanged, over the
  same protocol. The image therefore still contains Node.
- The HTTP and WebSocket API, so that the web client, the e2e suite and `pnpm bench:core` run
  against both cores. Stored formats and internal protocols may change without migrations.
- The desktop app embeds the Node core until the server cores are compared. Then it gets the Rust core
  too, on `rust-core` (owner, 2026-12-24), as a child process of the app without an open port
  ([plan](../progress/rust-plan.md), package X).
- The Rust core runs on Linux and Windows; macOS is out of scope for now (owner, 2026-12-24). The Node
  core and its desktop build for macOS stay as they are.
- Files are copied as Node copies them. Faster ways of particular file systems (reflink,
  `copy_file_range`, `CopyFileEx`) are out of scope, also after the comparison (owner, 2026-12-24).
- The Node core stays in the repository and works. The Rust work stays on the branch `rust-core`;
  nothing of it enters `dev` before the owner decides.

**The goal is a real comparison** of speed and memory. Nothing is simplified for better numbers: safe
writes, access checks in every use case, one process per job, kill and resume are the same.

**Measured before any decision about replacing the Node core:**

1. Both cores pass the same black-box tests, the kill matrix and the e2e suite.
2. `pnpm bench:core` in full, on an idle machine, both cores alternating, at least three rounds, on
   Linux and on Windows, against a new Node baseline of the shipped bundle that includes the work of
   `perf/fs-calls`. The baseline of 2026-12-23 measured the `tsc` output and is not used.
3. Memory of the whole process tree with and without a running plugin host, because the plugin host
   is the same Node process in both.
4. The Rust core with response validation on and off, side by side (ADR-0040, 7). The figure with
   validation on is the one compared with Node first.
5. The start time of the executable on its own line, as a worker and as a server, because every job
   pays for it.
6. The size of the image, the lines of code and the build and check times of both.
7. Then the desktop app with each core: memory, installed size and start time.

The results go to the owner, who decides whether the Rust core replaces the Node core, stays beside
it or is dropped. No threshold decides it automatically.

## Outcome 2026-12-24: the Rust core replaces the Node core

The owner decided after the comparison: fdash goes with the Rust core. The Node core leaves the repository before the first
release and stays in the git history. The measurements are in [docs/benchmarks.md](../benchmarks.md) and
[rust-desktop.md](../progress/rust-desktop.md), the plan of the removal in
[remove-node-core.md](../progress/remove-node-core.md).

This ends three points of the amendment above: that the Node core stays in the repository and works, that the desktop app
embeds it, and that its desktop build for macOS stays as it is (what happens to that package is a question to the owner in the plan).
Unchanged are the five properties, Node as the runtime of JavaScript plugins, and Linux and Windows as the systems of the Rust core.
The condition of the switch, a link of our own to the plugin hosts, is met before the first release ([rust-plan.md](../progress/rust-plan.md), section 12).
