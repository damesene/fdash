# ADR-0043: The core is written in Rust; the Node core leaves the repository

- **Status:** Accepted (owner, 2026-12-24)
- **Date:** 2026-12-24

## Context

fdash has two complete cores with the same contracts, ports and process boundaries: the first one in TypeScript
on Node, and one in Rust. [ADR-0021](0021-rust-core-migration-path.md) kept the way to Rust open,
because the owner expected that fdash may need fewer resources later (a small NAS, many worker and
plugin processes, CPU-heavy jobs). On 2026-12-24 the owner approved the rewrite as a real comparison, without a threshold
that would decide by itself, and then decided from its results.

Keeping both was only meant for the comparison: every change of behaviour would have to be made twice.

### What was measured

**The desktop app** with each core, packaged from the same sources, on one quiet machine on 2026-12-24, medians of 8
alternating runs ([rust-desktop.md](../progress/rust-desktop.md), section 10, "Measurement"; the sizes are from its
section 9). Memory is private memory on Windows and PSS on Linux.

|                                   | Windows, Node | Windows, Rust | Linux, Node | Linux, Rust |
| --------------------------------- | ------------- | ------------- | ----------- | ----------- |
| Start to the first 10,000 listing | 854 ms        | 680 ms        | 1,202 ms    | 476 ms      |
| Listing of 100,000, first rows    | 1,443 ms      | 950 ms        | 4,471 ms    | 924 ms      |
| Copy of 2,000 files of 4 KB       | 2,755 ms      | 1,395 ms      | 608 ms      | 364 ms      |
| Memory at rest, whole app         | 489 MB        | 386 MB        | 456 MB      | 430 MB      |
| Memory after 100,000, whole app   | 776 MB        | 576 MB        | 754 MB      | 621 MB      |
| Whole app, unpacked               | 410.1 MB      | 427.1 MB      | 321.4 MB    | 337.1 MB    |

- Linux ran in a container in WSL, which probably makes the gap larger than on native Linux. Native Linux was not
  measured.
- Only the totals of memory compare, because shared pages move between Electron and the core.
- The app gets larger with the Rust core, not smaller.

**The server cores**, with `pnpm bench:core --matrix` on one machine on 2026-12-24
([results and how to read them](../benchmarks/cores-2026-12-24/README.md)). Medians; in brackets the ratio to Node, below 1 is less.

With the same work as Node, so with response validation on (3 rounds;
[Windows](../benchmarks/cores-2026-12-24/windows-listings.md), [Linux](../benchmarks/cores-2026-12-24/linux-listings-pinned.md) pinned to two processors):

|                            | Windows, Node | Windows, Rust    | Linux, Node | Linux, Rust     |
| -------------------------- | ------------- | ---------------- | ----------- | --------------- |
| Listing of 100,000 entries | 606 ms        | 406 ms (0.67x)   | 722 ms      | 263 ms (0.36x)  |
| Its peak memory            | 401 MiB       | 128 MiB (0.32x)  | 476 MiB     | 330 MiB (0.69x) |
| 200 small copy jobs        | 12,291 ms     | 1,043 ms (0.08x) | 5,735 ms    | 470 ms (0.08x)  |

As the Rust core ships, without response validation (2 rounds; [Windows](../benchmarks/cores-2026-12-24/windows-all.md),
[Linux](../benchmarks/cores-2026-12-24/linux-all.md) not pinned):

|                               | Windows, Node | Windows, Rust    | Linux, Node | Linux, Rust      |
| ----------------------------- | ------------- | ---------------- | ----------- | ---------------- |
| Start to the health answer    | 192 ms        | 57.6 ms (0.30x)  | 175 ms      | 36.5 ms (0.21x)  |
| Copy of 10,000 files of 1 KiB | 14,072 ms     | 6,931 ms (0.49x) | 2,782 ms    | 1,330 ms (0.48x) |
| Delete of 10,000 files        | 2,501 ms      | 1,103 ms (0.44x) | 424 ms      | 113 ms (0.27x)   |
| Download of 1 GiB             | 711 ms        | 518 ms (0.73x)   | 440 ms      | 277 ms (0.63x)   |
| Upload of 512 MiB as a job    | 404 ms        | 359 ms (0.89x)   | 730 ms      | 140 ms (0.19x)   |
| Checksum of 1 GiB by a plugin | 4,371 ms      | 4,341 ms (0.99x) | 5,010 ms    | 5,131 ms (1.02x) |

- Work done in JavaScript plugins gets no faster: they run in the same Node process under both cores.
- Uploads on Windows gain little, and the ranges of both cores overlap.
- Linux is WSL2 again, which hurts Node: without the two processors its listing of 100,000 takes 3,840 ms.
- An older Rust executable was **slower than Node in the listings on Windows** (3.63x for 100,000 entries); the listing was rewritten
  before these runs.

## Decision

1. **The Rust core in `rust/` is the only core**, for the server, the job workers and the desktop app. Layers, ports,
   contracts and process boundaries stay as they were.
2. **The Node core leaves the repository before the first release** (`v0.9.0`), in the steps of
   [remove-node-core.md](../progress/remove-node-core.md): `apps/server`, `apps/worker`, the core of `apps/desktop`, and the
   packages `domain`, `application`, `core-api`, `adapters-node` and `job-runtime`. Nothing is deleted before the behaviour that only
   Node tests prove is covered for the Rust core.
3. **Before the first release** the link to the plugin hosts becomes our own framing over stdin and stdout instead of
   Node's IPC channel (owner, 2026-12-24; [rust-plan.md](../progress/rust-plan.md), section 12).
4. **Node stays where its language is the point:**
   - it runs JavaScript plugins, in `apps/plugin-host` under Node's permission model, in the image and in the desktop app
     ([ADR-0041](0041-desktop-app-with-a-native-core.md)), which ships a Node of its own instead of using Electron's
     (owner, 2026-12-24);
   - the web client, the plugins, the SDK, the contracts (zod) and the tooling stay TypeScript, so Node builds the web app and
     runs the checks. The Rust types and tables are generated from the contracts.

   Where WebAssembly plugins run is the subject of ADR-0042, not of this one.
5. **Linux and Windows** are the systems of the core. macOS is out of scope for now, and the first release has no
   desktop package for it (owner, 2026-12-24).

### How the behaviour stays proven

The TypeScript code was the specification of the Rust core. After the removal the specification is:

- **The conformance suite** (`tooling/conformance`): black-box cases over HTTP and WebSocket against a started core with real
  workers and plugin processes. A rule that is visible from outside gets a case there.
- **Examples of the domain rules** in `rust/crates/domain/tests/examples/`, one file per subject, which say in words which rule broke.
- **Fixed vectors** in `rust/vectors/domain/`: inputs and answers of the TypeScript domain, made while it existed and guarded by
  checksums. A rule that changes on purpose removes exactly its lines and gets an example. They are never made again from
  Rust, which would test the code against itself ([rust/vectors/README.md](../../rust/vectors/README.md)).
- **The generated part**: types, schema tables and vectors of the contracts still come from the zod schemas, and a test
  fails when they are stale.
- The translated tests of each crate, the kill matrix of the job executor, property tests, and the e2e suite, which knows no core.

### Where the Node core is

In the history of `dev`. The last commit with both cores complete is `6625de03`; the one
after it removes the desktop app's part of the Node core. The last one with the Node core of the server is `ee442de7`. The
commits of the rewrite were squashed on 2026-12-25; the single ones are on the branch `backup/dev-before-final-squash`. All of
`dev` was squashed once more before 0.9.0; its commits until then are on `backup/dev-before-release-squash`.

## Alternatives considered

- **Keep both cores.** Each would go on checking the other, but every change costs twice, and a user would have to choose between two
  servers that do the same.
- **Drop the Rust core and stay with Node.** One language and less work now. The owner decided otherwise from the results.
- **Only the worker in Rust** (step 1 of ADR-0021). Two languages in the core and a link between them for good, and the
  server's own memory and listings stay as they are.
- **Leave the Node core in the repository, unused.** Code that nothing runs goes stale, and its tests cost time in every check.
  The history keeps it as well.

## Consequences

**Easier**

- Less time and memory in the server and in the desktop app, as measured above, most of all with many small jobs.
- One place for each change of behaviour. About 77,700 lines of TypeScript go, tests included.
- Files are opened relative to open folders and all children of a process end with it on Windows, which Node does not offer
  ([ADR-0040](0040-differences-of-the-rust-core.md), points 3 and 4).

**Lost, and accepted**

- **One language for everything.** A change that crosses the core and the web client or a plugin now needs Rust and TypeScript, and the
  contracts reach the core only through a generator.
- **The second implementation as a check.** Two cores with one contract found each other's mistakes. From now on nothing
  contradicts a mistake that is made in the Rust core and in its test. The conformance suite, response validation in debug builds and CI, and the
  fixed vectors replace that only in part.
- **New answers from the domain vectors.** Only the TypeScript domain could make them.
- **macOS**, which the Node core could run on, and Linux systems with a glibc older than 2.34 for the desktop package.
- Everybody who works on the core needs `cargo`. That an arm64 image can be built in time was the largest open risk
  of the release; the dry run 51624092556 of 2026-12-24 built and checked it on a native runner in under 4 minutes.

**Other decisions.** What concerns the code of the Node core stays true until that code is deleted, step by step.

- **ADR-0021** is completed by this one: the option it kept open was taken. Its five properties stay as rules, now for their own sake:
  neutral wire formats, black-box end-to-end tests, portable stored formats, processes as seams, structured paths. So does its
  amendment of 2026-12-23 about JavaScript plugins. "The Node core stays in the repository and works" and "the desktop app embeds the Node core" no longer
  hold. Its text is not changed, and the hash is recorded here instead of there.
- **Superseded at the removal:** ADR-0039 (synchronous file calls in the Node worker) and ADR-0008 (the route layer on Fastify; its
  contract-driven route table stays).
- **Amended at the removal:** ADR-0001 (language, runtime, libraries), ADR-0002 (how a worker is started), ADR-0005 and
  ADR-0007 (names of packages), ADR-0006 (reason for Electron, with ADR-0041), ADR-0009 (`tsc` only for the plugin host and tools), ADR-0014
  (the link) and ADR-0030 (list of packages). Their decisions stay.
- **ADR-0040** compares with a core that will be gone. It stays as the record of why the Rust core behaves so; the rules
  in it that go on (heartbeat, limits of the JSON reader, HTTP of plugins) move to the topic files.
- The brief gets the wording the owner approved on 2026-12-24 as the last step of the removal.
