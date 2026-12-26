# Rust core: plan

**Finished.** The Rust core is the only one ([ADR-0043](../adr/0043-the-core-is-written-in-rust.md)). The plan speaks of the time when
both cores existed and the TypeScript code was the specification.

The complete core of fdash in Rust, workers included, on the branch `rust-core`. Decision and scope:
[ADR-0021](../adr/0021-rust-core-migration-path.md), last amendment. Allowed differences from the
Node core: [ADR-0040](../adr/0040-differences-of-the-rust-core.md). Everything else behaves as the
Node core does; its TypeScript code and tests are the specification.

Facts marked **(probe)** were tried on 2026-12-24 with the real schemas or processes, on Windows 11 and
in a Linux container on it. Facts marked **(unverified)** were not.

## 1. Before the start

`rust-core` was made from `dev` at 9261cf64. Steps 1 to 3 of the foundation (section 9) do not depend on
the points below and started on 2026-12-24. Its step 4 starts when:

1. `perf/fs-calls` is in `dev` with green CI (section 10), and `dev` is merged into `rust-core`;
2. a new Node baseline of the shipped bundle exists for Linux and Windows. The code can start without
   it, the comparison cannot.

`dev` is merged into `rust-core` (never rebased) before each phase. A behaviour change in `dev` that
arrives this way is ported by the owner of the package it touches.

## 2. Workspace

Everything is in `rust/`, so TypeScript tools ignore one folder.

| Crate               | Node counterpart             | May depend on (workspace)                                             | Third party                                                                                                                                                                    |
| ------------------- | ---------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fdash-json`        | none (ADR-0040, 6)           | nothing                                                               | `ryu-js`                                                                                                                                                                       |
| `fdash-domain`      | `domain`                     | json                                                                  | `thiserror`, `unicode-normalization`                                                                                                                                           |
| `fdash-contracts`   | `contracts`                  | json                                                                  | `regress`, `url`                                                                                                                                                               |
| `fdash-application` | `application`                | domain, json                                                          | `async-trait`, `bytes`, `futures-util`, `tokio` with the feature `sync` only                                                                                                   |
| `fdash-core-api`    | `core-api`                   | domain, application, contracts, json                                  | `base64`, `bytes`, `futures-util`, `serde_json`, `sha2`, `tokio` with the feature `sync` only                                                                                  |
| `fdash-os`          | none (ADR-0040, 6)           | nothing                                                               | `rustix`, `windows-sys`, `libc`, `hmac`, `sha2`, `wasmtime` behind a feature of that name                                                                                      |
| `fdash-adapters`    | `adapters-node`              | domain, application, contracts, core-api (`wire`), json, os           | `async-trait`, `tokio`, `rusqlite`, `serde-saphyr`, `ureq`, `rustls`, `sha2`, `hmac`, `base64`, `uuid`, `getrandom`, `flate2`, `semver`, `bytes`, `futures-util`, `wasmparser` |
| `fdash-job-runtime` | `job-runtime`                | domain, application, contracts, core-api (`wire`), adapters, json, os | `memchr`, `sha2`                                                                                                                                                               |
| `fdash-wasm-host`   | `apps/plugin-host/src/wasm`  | application, contracts, json, os                                      | `wasmtime`, `tokio`, `bytes`, `futures-util`                                                                                                                                   |
| `fdash-server`      | `apps/server`, `apps/worker` | all                                                                   | `axum`, `hyper`, `hyper-util`, `tokio`, `url`, `futures-util`, `percent-encoding`, `httpdate`                                                                                  |

`fdash-os` knows wasmtime for one call: `Component::deserialize`, which is `unsafe`, stands there with the
check of the seal that makes it safe (`hmac`, `sha2`; ADR-0042).

`fdash-json` holds JavaScript's texts and JSON values. Without it the domain, which may not know the
contracts, would need a second model of the plugin input, error details and form values it carries, and a
conversion at each boundary. It is no layer and has no I/O.

Development only: `proptest` and `tempfile`, and `tokio` in `fdash-job-runtime`: its kill matrix
retries jobs with the server's use case, whose roots do their file calls on tokio's threads. The in-memory fakes of the ports are in
`fdash-application` behind the feature `testing`; the crate is its own development dependency, because its
integration tests need that feature.

- `fdash_adapters::server` holds the persistence adapters. `fdash-job-runtime` must not name it (one
  writer, principle 5).
- `fdash-application` has no runtime: `tokio::sync` works in any. `cargo check -p fdash-application`
  builds it with its own features only, so a use of `tokio::spawn` or `tokio::fs` fails there. A port
  `TaskSpawner` starts background work.
- All versions stand in `[workspace.dependencies]`, and the foundation declares every one of them, so
  that parallel packages do not collide in `Cargo.lock`. Until the integration cargo's own lint
  `unused_dependencies` is therefore off; step I turns it on. A new dependency is a separate commit.
- **Platforms: Linux and Windows** (owner, 2026-12-24). There is no code, dependency or CI job for
  macOS, and `fdash-os` refuses to compile elsewhere with a clear message. Everything that depends on the
  system stands in `fdash-os` and behind the ports, so another platform is an addition there. The Node
  core and its desktop build for macOS stay as they are.
- `edition = "2024"`, `rust-version = "1.100"`. CI pins 1.100.1. There is no `rust-toolchain.toml`,
  because rustup would install another toolchain on every machine that enters the folder.

### Build and checks

- `pnpm check:rust` (`tooling/rust/check.mjs`): `cargo fmt --check`, `cargo clippy --workspace
  --all-targets -- -D warnings`, `cargo test --workspace`, the check of `fdash-application` alone.
- `pnpm check` has one more step, `rust`, that calls it. The step stores a hash of its inputs
  (`rust/**`, the generated files, the vectors) after a pass and answers at once while they are the
  same, so work on TypeScript does not wait for Rust. Without `cargo` it prints that it did not run and
  passes; CI always runs it (`--always`).
- The rules of section 7 that need no compiler are TypeScript tests in `tooling/architecture`, and so
  is the check that generated files are fresh. They run in today's Vitest without Rust.
- CI: a job `rust` on Linux and Windows (the whole check; `cargo-deny` on Linux, for the targets
  named in `rust/deny.toml`), and a job that runs the conformance suite (section 8), against the
  Node core until D adds the Rust core to its list. `rust-core` is added to the
  branches that start CI. The required job `ci` waits for them.
- Release profile: `lto = "thin"`, `codegen-units = 1`, `panic = "unwind"`, symbols stripped. A panic
  must unwind so that one failed request does not end the server.
- Image: a second build stage compiles `fdash-server`; the runtime image keeps Node, `apps/plugin-host`,
  the plugins and the web assets, and drops the server and worker bundles.

## 3. Types from the contracts

**Decision: an own generator that walks the zod definitions** (`tooling/rust-codegen`, in the
manner of `tooling/wit-codegen`), with committed output in `rust/crates/contracts/src/generated/`,
`pnpm gen:rust-contracts` and a test that fails when it is stale.

| Way                                   | Result with the real schemas **(probe)**                                                                                                                                                     | Verdict    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| zod to JSON Schema to `typify` 0.11.0 | Fails on `PluginAssetParams` (a parameter named `*`). Without it 29,752 lines for 302 schemas. Union keys and zod's messages are not in the JSON Schema, so equal errors need another source | no         |
| Own generator from zod definitions    | 302 schemas give 453 types in 4,282 lines; they compile and round trip. Of 7,780 valid values 7,709 came back equal, 65 without their defaults, 6 wrong (all `PluginRpcMessageSchema`)       | **chosen** |
| Types by hand                         | Not tried. About 7,900 lines of contracts that change with every feature, and nothing that proves them equal                                                                                 | no         |

The generator emits for each schema a type and a static table that describes the schema. The contracts
use about 20 zod constructs and no refinements or transforms; the generator fails on one it does not know.
Nothing in a message is written by hand, so a new protocol version is a run of the generator (tried with
the worker protocol 11 of `perf/fs-calls`).

**Order at each boundary:** parse the JSON, check the value against the table, then make the type from
it. The check gives zod's issues (path, message, order), so the wire keeps
`details.issues[{path, message}]`. The probe reached 98.3 % equal issue lists; the acceptance limit is
100 % of the vectors, and the crate meets it.

**No serde for messages** (a change made in step 2). The first plan was serde types over `serde_json`. The
crate has its own JSON value, reader and writer (the crate `fdash-json`) and a small trait `Wire` with
two generic writers (text, value) instead, because:

- `serde_json` neither reads nor writes a lone surrogate (`"\udc80"`), which a peer may send in any
  text and Node passes on. `deserialize_bytes` reads it, but there is no way to write it;
- the difference between a missing field, `null` and a default, unions told apart by `true` and
  `false`, and constants need hand-written serde code for each case;
- one table serves the check of requests and, when switched on, of responses, without a second model.

The types are plain structs and enums, so nothing outside the crate sees the difference.

To take care of:

- string lengths count code points (zod 4.6 does), positions and patterns UTF-16 units; 5 of about 31
  patterns use lookahead, hence `regress`;
- defaults are filled in when the type is made, after the check;
- texts that may hold anything are `WireText`: a `String`, or UTF-16 units when there is a lone
  surrogate. A text whose pattern allows only ASCII is a `String`. Names that are not UTF-8 do not
  need this: on the wire they are `{ bytes }` (ADR-0004);
- integers are `i64` or `u64`; other numbers are `f64` written as JavaScript does (`1703`, not
  `1703.0`);
- fixed fields (`type`) are written first, so the order of keys can differ from Node's;
- names are sorted by UTF-16 units, not by bytes, or listings come in another order.

## 4. Crates

Versions, licences and dates are from crates.io on 2026-12-24. The licences are permissive (MIT,
Apache-2.0, ISC and the like), so AGPL-3.0 allows them (ADR-0030); the last column names those that
are neither MIT nor Apache-2.0. For CDLA-Permissive-2.0, a licence for data, this is **(unverified)**.

| Purpose             | Crate (last release)                                                            | Reason                                                                                                                                                                                                                                                                                                    | Licence note                          |
| ------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Async runtime       | `tokio` 1.55.0 (2026-12-20)                                                     | What axum and hyper need; in a worker only for jobs with plugins (ADR-0040, 17)                                                                                                                                                                                                                           |                                       |
| HTTP, WebSocket     | `axum` 0.8.9 (2026-04-14) on `hyper` 1.13.1 (2026-12-07)                        | Routing and upgrades without owning them. Its WebSocket is `tokio-tungstenite`. `fastwebsockets` has had no release since 2025-01                                                                                                                                                                         |                                       |
| SQLite              | `rusqlite` 0.44.0 (2026-12-10), `bundled`                                       | Synchronous like `node:sqlite`; the bundled library is the same on every platform. `sqlx` adds an async layer over one writer                                                                                                                                                                             |                                       |
| JSON                | `serde_json` 1.0.157, not for messages (section 3)                              | Standard. `simd-json` and `sonic-rs` only if a profile shows JSON                                                                                                                                                                                                                                         |                                       |
| Patterns            | `regress` 0.12.0 (2026-08-23)                                                   | ECMAScript semantics with lookahead, which `regex` lacks                                                                                                                                                                                                                                                  |                                       |
| Numbers             | `ryu-js` 1.0.4 (2026-11-22)                                                     | Writes numbers as JavaScript does                                                                                                                                                                                                                                                                         |                                       |
| URLs                | `url` 2.5.9 (WHATWG)                                                            | `z.url()` and the network allow-list of plugins read a URL as `fetch` does. `ureq` needs it too. Added in step 2                                                                                                                                                                                          |                                       |
| Bytes               | `bytes` 1.12.2                                                                  | A piece of a stream is a view of what was read, never a copy, from the pipe to the HTTP response. The ports name it, so `fdash-application` uses it too (step 6)                                                                                                                                          |                                       |
| Errors              | `thiserror` 2.0.24                                                              | Typed errors. No `anyhow`: expected failures are domain errors                                                                                                                                                                                                                                            |                                       |
| Configuration       | `serde-saphyr` 3.1.0 (2026-12-13)                                               | `serde_yaml` is deprecated. With `strict_booleans`, because by default `yes` and `on` are true **(probe)**. It also reads `1_000` as a number, Node as text: refuse it                                                                                                                                    |                                       |
| Unix calls          | `rustix` 1.1.7 (2026-12-22)                                                     | Safe `openat2`, `statx`, `renameat2`, signals. `cap-std` hides the calls we count, and by its design an absolute link is an escape even into the root **(unverified)**                                                                                                                                    |                                       |
| Windows calls       | `windows-sys` 0.101.0 (2026-11-30)                                              | Raw bindings by Microsoft                                                                                                                                                                                                                                                                                 |                                       |
| HTTP client         | `ureq` 3.6.0 with `rustls` 0.23.49 (`ring`) and `webpki-roots` 1.0.12           | Blocking, for `http.fetch` in the worker. `rustls` is named directly, because ureq 3.6 brings `aws-lc-rs` otherwise, which needs CMake and a C compiler. Mozilla's roots, as Node has them. Redirects off; decompression as in Node                                                                       | `webpki-roots` is CDLA-Permissive-2.0 |
| Hashes, tokens      | `sha2` 0.11.3, `hmac` 0.13.0, `base64` 0.23.1, `uuid` 1.30.0, `getrandom` 0.4.4 | Pure Rust. `getrandom` gives keys and tokens the random bytes of the system; `uuid` brings it anyway. Whether `sha2` is as fast as Node's OpenSSL is **(unverified)**                                                                                                                                     |                                       |
| Plugin packages     | `flate2` 1.1.11 and an own zip reader                                           | Today's reader (`zip-extract.ts`) is strict on purpose; `zip` 9.10.1 accepts more                                                                                                                                                                                                                         |                                       |
| WebAssembly plugins | `wasmtime` 52.0.1                                                               | Runs components with the asynchronous WIT, each with a memory limit, without Node (ADR-0042, which compares the alternatives and says how long the release gets fixes). Only Cranelift, the component model and threads for compiling: no WASI, cache, profiler or text format                            | Apache-2.0 with LLVM exception        |
| Component reader    | `wasmparser` 0.264.0                                                            | Reads what a component imports and exports when its plugin is installed, so that one built for another version of the plugin API is refused there and not at its start. wasmtime brings the same version, so nothing is added to the build                                                                | Apache-2.0 with LLVM exception        |
| Search in text      | `memchr` 2.8.4                                                                  | Finds a plain text in the bytes of a file in a time that grows only linearly with the text, whatever the query (ADR-0051). Case is folded before by a small file of our own with the tables of the standard library. Other crates bring it anyway; `regex`, used first, made the executable 1.1 MB larger |                                       |
| Name filter         | `unicode-normalization` 0.1.26                                                  | NFD as in `name-filter.ts`                                                                                                                                                                                                                                                                                | also Unicode-3.0                      |
| Tests               | `proptest` 1.12.0, `tempfile` 3.27.0                                            |                                                                                                                                                                                                                                                                                                           |                                       |

Not needed:

- **images:** thumbnails are made by the renditions plugin in Node. The core only keeps the files and
  their index;
- **a file watcher:** no core watches folders (OQ-17);
- **`tracing`:** the `Logger` port is implemented directly and writes the JSON lines of today's log;
- **another allocator:** the system's. Trying `mimalloc` is a measurement of its own.

The feature sets stand in `rust/Cargo.toml`. `cargo-deny` 0.22.3 passes for the whole tree
(2026-12-24: advisories, licences, sources, no second version of a large crate); that AGPL-3.0 allows
`webpki-roots`' licence for data remains our reading, not legal advice.

## 5. Processes

One executable, `fdash-server`. Without arguments it is the server; with `--fdash-job=<id>` alone, as the
pools of both cores start it, it is a job worker, also the one that cleans up. The worker mode opens no
database, and starts an async runtime only for a job that runs plugins (ADR-0040, 17). The parts of the installation are looked for beside the executable;
`FDASH_APP_DIR` names another folder, for a core that runs from cargo's folder. The other variables are
those of the Node core.

**One link for every child: its stdin and stdout**, in the frames of `packages/contracts/src/ipc/link-frames.ts`
(ADR-0014, amendment of 2026-12-24), which carry messages and byte streams. Its stderr is the log. Until 2026-12-24 the
core imitated Node's IPC channel; nothing passes through `NODE_CHANNEL_FD`, libuv's frame or the C runtime's table
of handles any more. The Node launcher starts an entry that is not JavaScript with the same link, so the worker can
still be exchanged between the cores.

`fdash_os::process` starts children and has the blocking ends of a link; `adapters/src/process/` makes the
port `MessageTransport` of them. Each side of a link has two threads (in and out), and a parent one more that
waits for the exit. The same code serves the server, where one waits in async code, and the worker, whose
job threads wait blocking: streams and events can be waited for in both ways.

| Platform | How the child gets the link                                                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Linux    | Socket pairs on fds 0 and 1. Started with `posix_spawn`                                                                                                                                                |
| Windows  | Named pipes as `hStdInput` and `hStdOutput` of `CreateProcessW`, with a list of inherited handles. The parent's ends are overlapped, so that a close wakes a waiting read; the child's are synchronous |

A child takes the two ends at its start; from then on its own stdin is empty and its stdout is its stderr. The
tests of the link run today's plugin host under `--permission` on both systems, with bytes both ways at once, and
a plugin that writes into the link.

- **Start.** Explicit environment (`childEnvironment` rules), all other handles closed, no console
  window on Windows (the console of the parent, or `CREATE_NO_WINDOW` where it has none). Its own process group, except a
  sandbox, which stays in its worker's. On Windows the child starts suspended, enters its job object
  and is resumed.
- **Supervision.** Heartbeat 2 s, timeout 15 s, cancel grace 5 s, then SIGTERM, 3 s, SIGKILL to the
  group; on restart 2 s. The messages and the rules for invalid ones are today's. Exit is seen through
  `waitpid`, not through the closed pipe; bytes already in the pipe are read for up to 5 s after it.
- **Server death.** A child ends when its link closes, and on Windows with the job object. No
  `PR_SET_PDEATHSIG`: it follows the thread that started the child, not the process.
- **Orphans** at startup: found by executable and `--fdash-job=<id>`, never by PID alone, killed, their
  partial files removed by a worker.
- **Plugin hosts.** The same Node flags (`--permission`, `--allow-fs-read`, `--max-old-space-size`),
  the trust of the renditions plugin by package digest, crash policy, idle end and memory recycling.
  `FDASH_NODE` names the Node executable (default `node` from the path). A worker inherits no
  environment, so the server hands the variable on to it for the sandboxes of jobs.

**Threads of the worker:** the file thread runs the job; a reader thread receives cancel, answers and
`intentsRecorded`; a writer thread owns the channel; a heartbeat thread watches the file thread
(ADR-0040, 2). They share atomics and bounded channels, no async code.

**The server** runs tokio with at most 4 worker threads, one thread that owns SQLite and takes requests
through a channel, and a pool for file calls (16 threads; one that waits for a client holds none, so a write goes in pieces through `BlockingVfs::create`). `JobCoordinator` keeps its strict order: its
state is behind one `tokio::sync::Mutex`, which is served first come, first served, as the promise
chain is today.

## 6. File access

`BlockingVfs` (ADR-0040, 1) is implemented by `LocalVfs` over a small safe interface in `fdash-os`:
open a folder, look up, list, open, create exclusively, rename, link, remove, sync, free space.

- **Linux.** Open the root with `O_PATH`, then the parent folder with `openat2` and `RESOLVE_BENEATH |
  RESOLVE_NO_MAGICLINKS`, then work with `*at` calls on that handle. **(probe)** In a container under
  Docker's default profile `openat2` works, and `..` and absolute links out of the root fail with
  `EXDEV`. An absolute link into the root fails too, although Node follows it: on `EXDEV` the path is
  resolved as Node does, and the result opened from the root with `RESOLVE_NO_SYMLINKS`. On `ENOSYS` or
  `EPERM` (old kernels, strict profiles) the walk below is used.
- **Fallback on Linux** (old kernels, strict profiles). One `openat` with `O_NOFOLLOW | O_DIRECTORY` per name; links are read and
  followed by us, inside the root, at most 40.
- **Windows.** `CreateFileW` with `FILE_FLAG_BACKUP_SEMANTICS`, `GetFinalPathNameByHandleW` on the opened
  handle compared with the root's; items opened with `FILE_FLAG_OPEN_REPARSE_POINT`; rename and delete
  through the handle (`SetFileInformationByHandle`). Long paths and reserved names as in
  `platform-names.ts`. Flushing needs write access.
- **The root is opened for each batch**, not kept open: a kept handle would block unmounting a
  disk and go on using the old one after another is mounted there.
- **Within a batch the parent handle is kept** (a folder listing, a group of steps in one folder). That
  makes fewer calls than Node does, and is the kind of gain the comparison is about. The checks of
  file-jobs.md stay.
- **Listings** run as one task: read the names, look each up relative to the folder, count children
  within today's budget, look at cancel between entries. When the first 64 lookups average over 1 ms
  (a network disk), or the folder has 2,000 items or more, the rest is split among 4 threads, as many
  as Node's thread pool runs. On Windows an item is looked up by name without opening it
  (`NtQueryInformationByName`, `ItemLooks`), and opened only when it is a reparse point or the
  filesystem answers no such question (a network share). The size and times in the folder's own
  record are never used: NTFS updates them late (hard links, open files, folders with new items). A
  listing returns the whole folder with `complete: true`, as Node's does.
- **Copies** read and write in chunks of at most 1 MiB with SHA-256 where Node computes it. No
  `copy_file_range`, reflink or `CopyFileEx`: ways of particular file systems are out of scope, also after
  the comparison (owner, 2026-12-24).

How the guarantees of [file-jobs.md](../architecture/file-jobs.md) are kept:

| Guarantee                             | In Rust                                                                                                                                                                |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity, `born`, hard links, lineage | `statx` on Linux, `GetFileInformationByHandleEx` on Windows. The strings are those of Node (`local:dev:ino`), a creation time equal to the change time or 0 is unknown |
| Two views of one folder               | The same marker files and lookups (`FolderViews`, `FolderMarkers`)                                                                                                     |
| Safe write                            | Partial file created exclusively, written, checked through its handle, renamed; `RENAME_NOREPLACE` where there is no overwrite, else today's check                     |
| Last check of a moved source          | The same, immediately before the removal                                                                                                                               |
| Steps recorded before they begin      | The file thread sends `stepsIntended` and waits for `intentsRecorded`. Ended steps leave first on the same channel                                                     |
| Groups of 64 steps or 8 MiB, one sync | The same `StepWindow`; the files of a group are synced by up to 4 threads, then each folder once                                                                       |
| Resume                                | The table of file-jobs.md row by row, as one function that returns an enum                                                                                             |
| Cancel                                | An atomic flag, looked at before each call and between chunks. A failed or cancelled group still finishes copies already made                                          |
| Hung disk                             | The watched heartbeat and the kill (ADR-0039). The removal of partial files is waited for at most 10 s; what is left is recorded and removed at the next start         |
| Sleeping disk                         | A call is watched only when one of the same kind was answered in the same folder a moment before (ADR-0040, 2). The rule is one type, tested without a disk            |
| Retried move                          | The same evidence as a resume: `copied`, identity, creation time, size and time. Never `succeeded` while files stay in both places                                     |
| File times                            | One type in `fdash-os`, whole seconds and nanoseconds, floor to the millisecond in one function. No time passes through an `f64` before that                           |

## 7. Quality rules

| Rule                                                                                                                                     | Enforced by                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `rustfmt` with defaults                                                                                                                  | `cargo fmt --check`                                                                |
| clippy `all` and `pedantic` as errors in `[workspace.lints]`; an exception is one lint with a reason (`allow_attributes_without_reason`) | clippy                                                                             |
| No panics for expected errors: `unwrap_used`, `expect_used`, `panic`, `todo`, `unimplemented`, `indexing_slicing` denied outside tests   | clippy                                                                             |
| `unsafe_code` forbidden in every crate except `fdash-os`; there each block has a `SAFETY` comment and `unsafe_op_in_unsafe_fn` is denied | rustc, clippy `undocumented_unsafe_blocks`                                         |
| Expected failures are `Result<T, DomainError>`. A panic in a request is a 500 and a log line, in a worker a crashed job                  | review, a test for each                                                            |
| No blocking file calls in async code: `std::fs` and `std::process` disallowed outside `fdash-os`, startup and tests                      | clippy `disallowed_methods`                                                        |
| Clock, random numbers and environment only in adapters and startup                                                                       | the same                                                                           |
| Crate dependencies as in section 2; `fdash_adapters::server` not used by the job runtime; third-party crates only where listed           | `tooling/architecture/src/rust-workspace.test.ts`, reads the manifests and sources |
| Files up to 300 lines without blank lines, comments and `#[cfg(test)]` modules; generated files exempt; no em dash                       | the same test                                                                      |
| Licences and advisories: allow-list, no unknown sources, no duplicates of large crates                                                   | `cargo-deny` 0.22.3 in CI; locally only when installed                             |
| Licence texts of what ships                                                                                                              | `cargo-about` 0.9.3 at release, in `THIRD-PARTY-NOTICES.md`                        |

Unit tests stand in the file they test; tests with files, processes or a database in the crate's
`tests/`. Names follow the TypeScript code (`JobCoordinator`, `step_window.rs`) so that both can be
read side by side, and each module's first line names its counterpart (since
the Node core left, 2026-12-25, it says what the file is for). AGENTS.md gets a section with these rules
from the foundation, on `rust-core` only.

## 8. Tests

**Three sources of truth**, in the order in which they help:

1. **Vectors.** TypeScript writes inputs and results to `rust/vectors/**/*.jsonl`, a test keeps them fresh,
   Rust reads them: contract validation, path parsing and text form, name rules and suggested names,
   numbered names, name filter, plan validation, query decoding, ranges, resume decisions, job
   changes, drafts and templates, uploads, downloads, forms. When a function gets new vectors, change
   its conditions by hand and see that the test fails: random inputs miss rare cases.
   Stored state has a file of its own: `stored-state.test.ts` (`adapters-node`) stores jobs, plugin data
   and user files and keeps the schema, rows and files in `rust/crates/adapters/tests/server/node_state.snap`;
   the Rust test reads them, stores the same again and expects the same text.
2. **Conformance suite.** `tooling/conformance`, Vitest over HTTP and WebSocket against a started core:
   `pnpm test:conformance --core node|rust`, and `--worker rust` for the Node server with the Rust worker
   (docs/testing.md). Every case runs against both. A case that only one core
   passes is a bug in one of them or a line in ADR-0040.
3. **Today's process tests and the e2e suite**, with the executable exchanged.

| Existing tests                                                                                                                                | Use                                                                                                                                                         | Package |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `packages/domain` (25 files), `packages/contracts` (19)                                                                                       | Vectors, property tests translated to `proptest`                                                                                                            | F       |
| `packages/application` (41), with the same fakes                                                                                              | Translated test by test: the main specification of coordinator and use cases, with the deny-all probe of each use case                                      | B, C    |
| `adapters-node/src/vfs` (`local-vfs-provider`, `local-mutations`, `overlapping-roots`, `write-new-file`, ...)                                 | Translated, on real folders                                                                                                                                 | A       |
| `job-runtime/src/executor`, `job-runtime/src/plugin-task`                                                                                     | Translated. The kill matrix is below                                                                                                                        | A, E    |
| `adapters-node/src/persistence`, `storage`, `config`, `renditions`, `plans`                                                                   | Translated                                                                                                                                                  | B       |
| `adapters-node/src/process`, `plugins`                                                                                                        | Translated, with today's plugin host as the child                                                                                                           | E       |
| `apps/worker/src/main.process.test.ts`, `apps/server/src/jobs/*.process.test.ts`, `plugins/plugin-tasks`, `plugin-mounts`, `plugin-downloads` | Unchanged against the Node server with the Rust worker (`FDASH_TEST_WORKER_ENTRY`, read by `isolation-core.ts`)                                             | A, E    |
| `apps/server/src/transport/http/**`, `transport/ws/register-event-socket.test.ts`                                                             | They use in-process fakes. What can be seen from outside moves to the conformance suite; the rest is translated                                             | D       |
| `apps/server/src/composition/start-core.process.test.ts`, `plugins/*.process.test.ts`                                                         | Moved to the conformance suite: start, restart with code 75, end with code 0, crash and recycling of hosts                                                  | D, E, I |
| `e2e/` (Chromium, desktop and Android profile)                                                                                                | Unchanged. `FDASH_E2E_CORE=rust` lets `playwright.config.ts` start the executable under the same supervisor                                                 | I       |
| `e2e/electron`, `transport/fetch`                                                                                                             | Not used until X. With X `e2e/electron` runs unchanged against both cores of the desktop app; the stream routes of `transport/fetch` are translated with it | X       |

**Kill matrix.** The plans of `killed-plan-cases.ts` are written again in
`job-runtime/tests/executor/support/kill_cases.rs` (13 short plans; as data they would need a reader of
their own). The Rust test ends the executor before and after every change of a
plan, resumes or retries, also after a second kill, and expects the files of an undisturbed run. It runs over the
in-memory file system and over real folders, also with file times just below a millisecond boundary and
before 1970 with a fraction. A process test then kills the real worker (SIGKILL, on Windows
`TerminateProcess`), or the server and then the worker, at random file calls under both servers
(`tooling/conformance/src/fault-cases/random-kills.conformance.ts`, seeded).

**Mixed runs.** Conformance and bench run in three combinations: Node server and Node worker, Node
server and Rust worker, Rust server and Rust worker.

## 9. Work packages

### F: foundation (one agent, first)

In this order, each a commit that passes `pnpm check`:

1. **Workspace** with all crates, dependencies and lints, `tooling/rust/check.mjs`, the `rust` step, CI,
   the architecture test, `cargo-deny` configuration, the AGENTS.md section, `.gitignore` for
   `rust/target`.
2. **`fdash-contracts` complete:** generator, validator, vectors at 100 %, `WireText` in both
   directions, the route table (method, path, limits, mutating) of all 63 routes, and the functions of
   the contracts that a core calls. Those only the web client or plugins call are not ported.
3. **`fdash-domain` complete:** `DomainError`, paths, names, plans, jobs, steps, all services. A name is
   its bytes; the lone surrogates of TypeScript exist only in its text form. `parseStepRef`
   came with the merge of `perf/fs-calls` (2026-12-24); `remainingPlan` and `endedOutcome` with the
   port of the fix of retries (C-151).
4. **Ports:** every interface of `packages/application/src/ports/` as a trait, plus `BlockingVfs` and
   `TaskSpawner`, with the promises of the TypeScript comments. Async ports use `async-trait`, because
   they are used as `Arc<dyn Port>`. Fakes of all of them behind `testing`. Where Rust has a better
   form than a translation, the port has it:
   - `CancelSource` and `CancelSignal` instead of `AbortSignal`; events of a worker and of a link come
     through a receiver, not through listeners;
   - what must be given back is a guard that does it when dropped (`Watch`, `PluginLease`);
   - the worker uses `BlockingVfs`, `BlockingRoots` and a blocking `HttpClient`, the server the async ports;
   - `Entry` has no `name`: it is `path.name()`. The wire codec gives a root folder the empty name;
   - `call` of `PluginHosts` is typed by the export (`ListMount` answers a listing), so no answer is cast.
5. **Use case signatures:** the input, output and constructor of each use case in its final file, with
   a body that returns `UNSUPPORTED` (`not_ported`). A test compares the bodies still missing with two
   lists, one for B and one for C; each package shortens its own. (Both are done; the lists and
   `not_ported` are gone.)
   This lets D work beside B and C. All use cases share one `UseCaseDeps`; `testing::TestCore` fills it with
   fakes. `GetRoot` and `StatEntry` are ported and show the form.
6. **`fdash-os`: starting a child and the link** on Linux and Windows, proven by a test against today's
   plugin host including bytes in both directions, and by an echo worker under the Node server.
   This is the riskiest part, so it is not left to a package.
7. **`fdash-server`** that reads its mode and environment and ends cleanly, and
   `tooling/conformance` with the harness and one case (health) that passes with the Node core. Also the
   empty modules of all packages, so that none of them edits a `lib.rs`.

Done when: `pnpm check` passes on Windows and Linux, no port or shared type is missing in the lists of
the packages below, and an agent can start each package without editing another one's files.

### Parallel packages (after F)

| Package                        | Owns (in `rust/crates/`)                                                                                                                                                                                                                                                                                        | Builds on                                           | Done when                                                                                                                                                                     |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A Files and worker**         | `os/src/fs/`, `adapters/src/vfs/`, `job-runtime/src/executor/`, `job-runtime/src/worker_runtime/`, `server/src/worker/`                                                                                                                                                                                         | `BlockingVfs`, worker messages, link                | Translated vfs and executor tests and the kill matrix pass on Linux and Windows; the process tests of `apps/server/src/jobs` pass with the Rust worker under the Node server  |
| **B Storage and plugin logic** | `adapters/src/server/` (SQLite, JSON files, also those of plugins, plans), `adapters/src/config/`, `adapters/src/renditions/`, `adapters/src/system/` (clock, ids, log, events, identity), `application/src/plugins/`, `application/src/renditions/`, use cases for plugins, settings, user data and renditions | repository ports, `PluginHostPool` fake             | Translated tests pass; a database and user files written by the Node core of the same version are read, and the other way round                                               |
| **C Jobs and files logic**     | `application/src/jobs/`, `mounts/` (the resolver and its table exist), `idempotency/`, `restart_coordinator.rs`, use cases for files, plans, drafts, jobs, uploads, downloads and restart, `createUseCases` with the access probes                                                                              | `JobRepository`, `WorkerPool`, `RootRegistry` fakes | Translated tests pass, with the coordinator's order and restart tests; every use case has its deny-all probe                                                                  |
| **D API and transport**        | `core-api/` (all, `wire` first), `server/src/http/`, `server/src/ws/`, `server/src/static_files/`, `tooling/conformance/src/`                                                                                                                                                                                   | use case signatures, fakes                          | Every route has its handler, statuses, headers and limits; the conformance cases of D pass against the Node core, and against the Rust core as far as the fakes allow         |
| **E Processes and plugins**    | `adapters/src/process/` (link and launcher exist), `adapters/src/plugins/`, `job-runtime/src/plugin_sandbox/`, `job-runtime/src/plugin_task/`, `adapters/src/http/`                                                                                                                                             | `fdash-os` link, plugin messages                    | Pool, supervision, orphans and hosts pass their translated tests with the real plugin host; plugin tasks, mounts and downloads run under the Node server with the Rust worker |

Order between them:

- D does `core-api/src/wire/` first and commits it early, because A, B and E use it at their boundaries.
- E needs A's `worker_runtime` for the last part of its acceptance. A commits it, with the worker's
  threads, before the executor is complete.
- The merge order is D (`wire`), A, E, B, C, D, but each package merges as soon as it passes.
- Each package has its own worktree and target folder. `Cargo.toml`, ports, `domain`, `contracts` and
  `lib.rs` module lists belong to F. Who needs a change there makes it in a commit of its own, with
  the reason, and merges it before going on; the main session tells the others.
- The body of `InvokePluginCommand` (B) calls `checked_plan` and `create_template_draft` of C. C ports these two
  first and merges them early.
- B replaces `FakePluginAdmin`, and C `FakeUploadScheduler` and `FakeDownloadScheduler`, in `TestCore` by the real
  ones where a translated test needs them.
- The access test of C takes `UseCases` apart without `..`, so a use case without a probe does not compile.
- E writes the pool against a scripted worker, C the coordinator against the fake pool. Neither waits for
  the other.

### I: integration (one agent, last)

1. `server/src/composition/`: `start_core` in the order of `start-core.ts`, timers, shutdown, restart
   (code 75), main. The list of missing use cases is empty.
2. The whole conformance suite, the process tests, random kills, then e2e against the Rust core.
3. The image (`docker build --target runtime-rust`), `pnpm bench:core --matrix` in all three
   combinations (docs/benchmarks.md "Comparing the cores"), first only to find defects.
4. A review by an agent that did not write the code, against ADR-0040, file-jobs.md and the review
   checklist.
5. The comparison as in ADR-0021, with a profile of each scenario in which Rust is not faster. The
   results go to the owner; the desktop app follows (X) before the decision. It reports, side by side:
   - the Rust core **with response validation on and off**. The figure with validation on does the same
     work as Node and is the one compared with Node first; the figure without it follows as what the
     release build does (ADR-0040, 7);
   - **the start of the executable on its own line**: from the process start to the worker's first
     message, and to the server's health answer. Every job pays for it, so it must not hide in the
     time of `many-jobs`.

### X: desktop app (one agent, after the server comparison)

The desktop app gets the Rust core as well (owner, 2026-12-24), on `rust-core` only. Its versions with the
Node and with the Rust core are then compared: memory of the whole process tree, installed size, and time
from the start to the first listing. The owner decides about replacing Node only after that.

**Design:** [rust-desktop.md](rust-desktop.md), with the options compared, the steps and what is not verified. In
short: the core is a child process of the app (`fdash-server desktop`) over the link of section 5, no port is
opened, the main process passes the windows' messages on, and plugin hosts run on a Node that the
app brings. That the main process becomes a hop differs from ADR-0006 and the amendment of ADR-0014, so it is decided in
[ADR-0041](../adr/0041-desktop-app-with-a-native-core.md). Its first step, a trial, is
done: the pipes on Windows hold; the cost of the hop is to be measured again on a quiet machine.

**What the earlier packages must do for it**, so that X adds a transport and changes nothing else:

- `fdash-core-api` knows no HTTP library. A JSON route is called by its name with parameters, query, body,
  revision and idempotency key, and answers a value or an error body; the event protocol takes and gives
  text messages of a connection. D's HTTP and WebSocket code is one caller, X's link another.
- Stream routes take a neutral request (method, path, headers, byte stream) and give a neutral response.
  `axum` types stay in `server/src/http/`. This is what `createFetchHandler` is in the Node core.
- The composition (`start_core`) takes its data folder, its configuration and its end from the caller and
  starts no listener itself.

Done when: `e2e/electron` passes with both cores on Windows and Linux, a killed core comes back with the
windows open, no listening port exists while the app runs, and the comparison is measured.

## 10. Dependence on `perf/fs-calls`

In `dev` since 2ecf9f80 and merged into `rust-core` on 2026-12-24. The plan takes these from it:

- ADR-0039 and its section in file-jobs.md: which calls are synchronous, hung disks, the 10 s limit;
- `ReadOptions.now`, `OpenedContent.opened`, `ListOptions.childCounts`, and a `write` that answers
  `ALREADY_EXISTS` before it reads. They are part of `BlockingVfs`;
- worker protocol 11 with `synchronousFileCalls`; in Rust it only decides whether calls are watched;
- partial files without a look first, times and mode of a copy from the opened file, an intent recorded
  again when the source changed;
- `killed-plan-cases.ts` and `fewer-calls.test.ts`. The number of filesystem calls per file in the latter
  is the upper limit for Rust.

What its reviews found, which every package that touches files must know:

- **A disk that has to wake up must not get its job killed.** A call is watched in the way that ends the
  job only when one of the same kind was answered within the last 5 seconds. The exact rule is in ADR-0039
  ("Sleeping disks") and ADR-0040, point 2.
- **A retried move uses the same evidence as a resume** (`copied`, identity, creation time, size and time)
  and never says `succeeded` while files stay in both places. While the source is still there, that evidence
  is only a likeness: the step counts as done only when the target holds the same contents (checksum,
  whatever the setting; a link the same target; a `writeFile` the plan's content), else the item at the
  target is an existing one for the conflict policy.
- **The removal of partial files is waited for at most 10 s**; what is left is remembered for the cleanup
  at the next start.
- **File times come from one place and are never rounded through doubles.** A time just below a
  millisecond boundary, or before 1970 with a fraction, made a resumed move miss its own copy. The kill
  matrix contains such times.

Not taken: `FsCalls`, `SlowCalls` and `EventLoopTurns` exist only because of Node's event loop.

## 11. Risks and fairness

| Risk                                                                | Answer                                                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Subtle differences in file jobs lose files                          | Kill matrix, process tests under both servers, no new shortcuts in the first version |
| The coordinator's order differs, because Rust tasks run in parallel | One fair lock, the translated tests of order, random kills                           |
| Lone surrogates, number format, sort order                          | Vectors, solved in F before anything depends on them                                 |
| `dev` moves on while two cores exist                                | Merge before each phase; the conformance suite shows what is missing                 |
| Antivirus and disk cache distort file benchmarks                    | Alternate the cores, same folders, medians, state the spread                         |

What would make the comparison unfair:

| In favour of Rust                                                                                                 | In favour of Node                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Comparing with the old baseline (`tsc` output, before `perf/fs-calls`)                                            | A debug build, or a Rust build without the release profile                                                              |
| Paging in the listing scenarios, while Node returns the whole folder. Not done                                    | The plugin host in the memory figures: the same Node process in both. Report with and without                           |
| Faster system calls that Node could use too (`copy_file_range`, reflink). Not used (section 6)                    | `checksum-big-file` measures plugin code in Node under both cores. Marked as such                                       |
| No response validation (ADR-0040, 7). Both are reported; the figure with it turned on is compared first           | Stronger path checks and job objects, which Node does not have. Named, not subtracted                                   |
| Fewer syncs, or a larger group. The same numbers are used                                                         | SQLite and OpenSSL builds differ (`rusqlite` bundles its own, `sha2` is pure Rust). Versions are recorded               |
| Memory shared between server and worker of one executable. Real, but only visible as PSS, so the measure is named | Linux in WSL makes hand-offs between threads dear, which hurts Node; native Linux is needed for a statement about Linux |

## 12. For the owner

Work goes on with the defaults.

| Question                                                                          | Default                                                                                                          |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| What must the comparison show for Rust to replace the Node core?                  | No threshold; the owner decides from the results of both comparisons, the server's (I) and the desktop app's (X) |
| How long may both cores live side by side?                                        | Until that decision; then one of them is removed                                                                 |
| Does the desktop app get the Rust core?                                           | Decided by the owner on 2026-12-24: yes, on `rust-core`, after the server comparison (package X)                 |
| Which platforms does the Rust core support?                                       | Decided by the owner on 2026-12-24: Linux and Windows; macOS is out of scope for now                             |
| May `rust-core` be pushed, so that CI runs on Linux and Windows?                  | The main session pushes it after reviewing the foundation                                                        |
| May the Rust core later use faster copies than Node (reflink, `copy_file_range`)? | Decided by the owner on 2026-12-24: no, out of scope                                                             |

### Condition of switching to Rust

The owner decided for the Rust core on 2026-12-24. This condition had to be met before the first release
(`v0.9.0`):

- **Done:** the link between the Rust core and its children is our own framing over stdin and stdout (section 5,
  ADR-0014). Only the core, `apps/plugin-host` and the desktop app's end of the link changed, no plugin and not the SDK.
- **Done:** a plugin's `console.log` goes to the log, and what still reaches the link ends that plugin's process
  alone (`tests/pools/plugin_hosts/hostile.rs`).
- **Open:** that the throughput does not drop is not measured yet. `link_speed` (an example of `fdash-adapters`)
  measures starts, messages and bytes; it builds against the old link too.
- **Done:** a new look at `cap-std` and the process libraries, below.

The Node core leaves the repository after [remove-node-core.md](remove-node-core.md). With it these go: in `packages/adapters-node/src/process/` `fork-parent-transport.ts`,
`stream-transport.ts` with its tests, `binary-fds.ts`, and the `fork` half of `fork-process-launcher.ts`;
`packages/contracts/src/ipc/framing.ts` and `pipe-read-stream.ts` with their tests; and the call of `connectToForkingParent` in `parent-transport.ts`.

**Libraries instead of our own system layer** (recommendation: keep ours).

- **`cap-std` 4.0.3: no.** Its documentation says that a link to an absolute path is always an error, also inside
  the folder; Node follows it and so do we. Its `rename` always replaces the target; we need the form that does not.
  We would keep our own calls for those, for looking up a listing on Windows (`NtQueryInformationByName`) and for Linux
  without `openat2`, so there would be two systems of rules for one path.
- **`process-wrap` 11.1.0** (the successor of `command-group`): **no.** It wraps the standard library's `Command` with a process
  group or a job object, which are the short parts of our code (the job object has 56 lines). Its documentation does not mention
  the list of inherited handles or ending what is left of a group before the process is collected.
- **`std::process` on Windows: not yet.** Limiting what a child inherits (`spawn_with_attributes`, `inherit_handles`)
  is only in nightly Rust. Without it a handle of the server that is inheritable for a moment could reach a plugin.
- **`std::process` on Linux: possible now, and worth it when that file is touched next.** With only stdin and stdout to pass, `Command`
  with `process_group(0)` and socket pairs as `Stdio` could replace our `posix_spawn` and its `unsafe` code. Waiting
  and killing stay ours. Not tried.
