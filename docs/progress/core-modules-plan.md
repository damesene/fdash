# The core divided by domain: plan

Plan of 2026-12-26. The owner finds a division by domain better: more readable, it scales better, and it can be made of
modules. A whole feature stands together in one place, with the layers inside it. The decision is
[ADR-0056](../adr/0056-the-core-is-divided-by-domain.md) (accepted for steps 0 to 2 and the size rule, owner, 2026-12-26; the rest is open).
Steps 0 and 1 are built, see [section 12](#12-the-trial). The words for AGENTS.md are in section 9. Numbers of sections 1 to 8
are of commit `61cdde91`; "estimate" means not measured.

## In short

- **Four domains are always there:** files, settings, jobs, plugins. Each is one crate in `rust/crates/`.
- **Removable modules** are crates in `rust/modules/`: plugin repositories, undo, renditions, text scans.
- **Inside each crate the layers are folders:** `rules/` (no I/O), `api/`, `io/`, and `worker/` for what runs in a job's
  process.
- **They depend on each other in one line:** base, files, settings, jobs, plugins, modules, executable. A cycle does not
  compile.
- **Shared stay** the generated contracts, the crate with `unsafe` code, JSON, and a small base: process links, the
  state files and the database.
- **Order:** first a check that knows the domains, then plugin repositories as a trial, then undo in the new form. The
  base follows one domain at a time. After every step one can stop.
- **The hard part** is between jobs and plugins, which use each other today. 26 files of the jobs name plugins.
- **No Cargo features.** The executable does not get smaller. Section 8 says when its limit may be raised.

## 1. The domains

Every source file of the core was given to one domain, and the names that each file imports were followed to their file
(a script on the text, so approximate; without tests, fakes and generated code).

| Domain                    | Files, lines of code | What is in it                                                                                                                                                           | Kind           |
| ------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `base`                    | 102, 7071            | ids, errors, identity, access; clock, log, tasks, HTTP client; process links; configuration, state files, the database connection; routes and requests, events, restart | shared         |
| `json`, `contracts`, `os` | 81, 6524             | JSON values; generated wire types and their checks; calls of the system                                                                                                 | shared         |
| `files`                   | 70, 6475             | paths, names, entries, roots and drives, listings, contents, mounts as places, the local file system                                                                    | always         |
| `settings`                | 16, 1176             | settings of the user, data per user (ADR-0032)                                                                                                                          | always         |
| `jobs`                    | 169, 18277           | plans, drafts, operations and edits, the queue, steps, the executor, the worker, history; uploads and downloads (19 files, 1956)                                        | always         |
| `plugins`                 | 157, 16538           | manifests, packages, hosts and sandboxes, commands, forms, columns, pages, described screens, plugin settings and data, opening archives, the WebAssembly host          | always         |
| `plugin-repositories`     | 18, 1566             | the index, offers, downloads of packages                                                                                                                                | module         |
| `renditions`              | 17, 1682             | thumbnails, their cache, who makes them                                                                                                                                 | module         |
| `text-scans`              | 18, 2667             | line numbers and search in large text files                                                                                                                             | module         |
| `undo`                    | to come              | taking back a finished job                                                                                                                                              | module         |
| `server`                  | 36, 3143             | the executable: start and end, HTTP and WebSocket, web files, the desktop app's core                                                                                    | the executable |

**Viewers are no domain.** The viewer is a plugin page, so its files and links belong to `plugins`; its data in the core
are renditions and text scans, two modules with nothing in common.

**Why these are always there** (ADR-0031: core is what fdash is no file manager without, or what others rest on). Jobs,
files and settings need no reason. Plugins are core by that decision, and thumbnails, viewers and archives rest on them.
Uploads and downloads keep their state inside the `JobCoordinator`, so they are a folder in `jobs`, not a crate. Edits
inside files are an operation of a plan. The desktop mode is a way to reach the core and stays one folder in `server`.

### Who may use whom

```
server  ->  modules  ->  plugins  ->  jobs  ->  files  ->  base  ->  json, contracts, os
                                  ->  settings  ->  files
modules never use each other; nothing but server knows a module
```

What stands against it today, in files that import something of the other side:

| Wrong direction                        | Files    | What it is                                                                                                     | Way out                                                                                      |
| -------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| files to plugins                       | 5        | `PluginMountFactory`, `PluginMountProvider`, the signatures of archives                                        | they move to `plugins`; files keeps the port `PluginVfsProviderFactory` under a neutral name |
| files to jobs                          | 1        | a type of a log line                                                                                           | move the type                                                                                |
| **jobs to plugins** (back: 28)         | 26       | the pool starts sandboxes and compiled plugins; tables of reports; the worker runs plugin tasks and operations | section 3, "Jobs and plugins"                                                                |
| jobs to text scans                     | 2        | the scanner in the pool, the dispatch in the worker                                                            | a hook for "another piece of work in a worker"                                               |
| plugins to renditions, to repositories | 1, 1     | a size; the wiring                                                                                             | the size stays in `plugins` (it is in the plugin API); the wiring goes with the module       |
| base to every domain                   | about 10 | lists of modules (`mod.rs`), the SQLite folder, `CoreEvent`                                                    | section 3                                                                                    |

So files and settings come loose easily; the 26 files are the real work.

## 2. The form

One crate for each domain and each module. The compiler then forbids cycles and deep imports, for nothing.

| Folder          | May name                                                                                                  | Must not                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `rules/`        | the `rules` of the domains below, `json`; `async_trait`, `bytes`, `futures_util`, `tokio::sync`           | contracts, `os`, `api/`, `io/`, `worker/`, any other crate |
| `wire/`         | `rules`, contracts                                                                                        | `api/`, `io/`, `worker/`                                   |
| `api/`          | `rules`, `wire`, contracts, the routes of `base`                                                          | `io/`, `worker/`                                           |
| `io/`           | `rules`, `wire`, contracts, `os`, the `io` of the domains below, third-party crates listed for the domain | `api/`, `worker/`                                          |
| `worker/` (few) | `rules`, `wire`, `io`                                                                                     | `api/`, the state files and the database                   |
| `lib.rs`        | everything; exports what others may use, by folder                                                        |                                                            |

- **Checked by a test on the sources** (`rust-workspace.ts`, as it does for `fdash_adapters::server` today), with a
  violation proven for each forbidden pair. This is weaker than today, where a wrong step between layers does not
  compile. In return the borders between domains, which nothing checks today, are checked by the compiler.
- Clippy's `disallowed_methods` keeps files, network, clock and processes out of all crates as now. Rules stay testable
  in memory; each domain brings the fakes of its ports (feature `testing`).
- 300 lines a file, licences, the purpose line, `unsafe` only in `fdash-os`: unchanged.

**Extension points.** The base knows no domain. A domain and a module offer the same things, and `server` puts them
together:

| Point                                         | Replaces today                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| its routes, each with a handler               | the arms in `handlers/mod.rs` and `streams/mod.rs`                         |
| its use cases, made from its own dependencies | `UseCaseDeps` (31 fields) and `UseCases` (68), which every feature extends |
| its events: topic, for whom, wire form        | arms in `CoreEvent` and `event_routing.rs`                                 |
| a mode of the executable, a kind of worker    | `Mode::Fetcher`, the dispatch in `job_thread.rs`                           |
| what runs from time to time and at the end    | lines in `timers.rs`, `shutdown.rs`                                        |

Two guarantees of the compiler become tests: that every route has a handler (`server` compares with `ROUTES`, and
refuses two), and that every use case has an access probe (each domain runs its routes under a deny-all policy; a check
demands that test).

### One example before and after: plugin repositories

Before: 18 files in 4 crates and 10 folders, with 17 more that name them (lines of code in brackets).

```
rust/crates/
  application/src/
    repositories/{index 46, offers 93, service 193, mod 7}.rs
    ports/{plugin_index_store 17, plugin_repository_client 52}.rs
    use_cases/plugin_repositories.rs (146)
    testing/plugin_repositories.rs
  adapters/src/
    repositories/{address 39, fetcher 249, index_reader 119, process_client 202, mod 6}.rs
    server/storage/json_plugin_index_store.rs (96)
  core-api/src/
    handlers/plugin_repositories.rs (29)
    mapping/plugin_repository_dto.rs (67)
    wire/plugin_index_dto.rs (113)
  server/src/
    composition/plugin_repositories.rs (55)
    fetcher.rs (37)

  named in: application lib, ports/mod, use_cases/{mod, deps, catalog}; adapters lib, server/mod, storage/mod;
  core-api handlers/mod, mapping/mod, wire/mod; server lib, mode, environment, composition/{mod, plugin_adapters, start_core};
  and tests in application, adapters and core-api (access probes, seeds, fakes)
```

After:

```
rust/modules/plugin-repositories/
  Cargo.toml                 what it may use
  src/
    lib.rs                   the one public item, MODULE, and the wiring (was composition/plugin_repositories.rs)
    rules/                   no I/O: domain, application, json
      index.rs  offers.rs  service.rs  ports.rs  use_cases.rs
    wire.rs                  contract types to rules and back
    api/                     requests to use cases and answers
      handlers.rs  dto.rs
    io/                      files, processes, network
      address.rs  fetcher.rs  fetcher_process.rs  index_reader.rs  process_client.rs  index_store.rs
  tests/
    use_cases.rs  access.rs  index_store.rs  fakes.rs

one line each in: rust/Cargo.toml (its path), server/Cargo.toml, server/src/modules.rs;
one entry in RUST_CRATES (tooling/architecture), as every crate has one today
```

Before the domains are crates, `rules/` names `fdash_application` and `fdash_domain` instead of `fdash_plugins`, and
`io/` names `fdash_adapters`; only these imports change later. Its four files of contracts move to
`packages/contracts/src/modules/plugin-repositories/`. `web-core` and `apps/web` have that folder already. So the
feature has four places, one for each package, all with one name. The origin of a package (`PackageOrigin`,
`Plugin.repository`) stays in `plugins`: an upload needs it too.

### An always present domain: jobs

```
rust/crates/jobs/src/
  rules/    plans/ (plan, operations, validator, drafts)   queue/ (coordinator, limits, recovery)
            steps/ (intents, records, retry)   transfers/ (uploads, downloads)   ports.rs
  wire/     plan, job, step records, labels
  api/      jobs, plans, transfers
  io/       pool/ (starts and kills workers)   store/ (its tables: jobs, steps, logs, reports, folders)
  worker/   runtime/   executor/
```

## 3. Where a division by domain is hard

**Jobs and plugins.** A plugin starts jobs, and a job runs plugin code: tasks, operations such as "pack", archives as
sources. The line has to go one way. Plugins stand above, since plans and the executor make sense without plugins. So
jobs define what they need of "someone who runs an operation", and plugins implement it:

- in the server: the pool asks a port to prepare what a worker needs (compiled forms, sandbox options). The files are
  `compiled_forms.rs`, `plugin_jobs.rs`, `options.rs`, `start_job.rs`;
- in the worker: `plugin_sandbox/` and `plugin_task/` move to `plugins/worker/`. The executor calls them through a
  trait, as it does for plans already (`PluginJobs`);
- in the rules: `PluginTaskSupport`, `PluginTaskOutput`, `ReportTable` become types of jobs. `Operation::Plugin` stays:
  a plan names a plugin, it does not run one.

This is done inside today's layers first, as a change of its own with its tests. Only then does code move.

**The worker process.** One executable has all modes, so the worker is put together in `server`, from `jobs/worker/`,
`plugins/worker/` and the workers of modules. The rule that only the server writes state is held today by a crate's
name. New: opening the database or a state file needs a value `StateOwner`, which only the start of the server makes.
The worker has none, so it is again the compiler that forbids it. The messages to workers stay one contract.

**One SQLite file.** The connection, its thread and the schema's number stay in `base`. Each domain owns its tables and
statements: jobs have seven tables, plugins one (`plugin_kv`). The list of migrations has one order for the whole file,
so it stays one list, in `server`, of steps that the domains export. No table has a foreign key into another domain, and
that becomes a rule. A module brings no table; it keeps a versioned state file. Two files instead of one would be the
clean cut, but it moves users' data for no gain.

**The generated contracts** stay one crate. One generator writes them, the API's fingerprint covers all of them, and the
zod files are the source. The sources move into folders by domain; the Rust output follows by file name. A change of a
route therefore still touches `packages/contracts` and its domain.

**The crate for `unsafe`** stays single: it is small enough to be read as a whole, which is its purpose. So do file
handles, process groups and the loading of compiled plugins (`fdash-os`), and wasmtime stays in `fdash-wasm-host`, a
second crate of the domain `plugins`, because it is the slowest thing to compile.

**Events.** `CoreEvent` is a closed list with the types of four domains. It becomes a value with a topic, an audience
and its wire form, made by the domain. The compiler no longer finds a forgotten event; the check of the contract's list
of messages does.

**The base may become a dumping ground.** It holds what at least two domains use and what knows no domain. `RUST_CRATES`
lists its folders, so a new one is a visible decision.

## 4. Undo in this form

[undo-jobs-plan.md](undo-jobs-plan.md) stays as it is; this only says where the code goes. What decides whether a file
is removed stands beside the removal, so two mechanisms belong to jobs and are named for what they are. A hook in the
executor for the module was rejected for that reason.

| In jobs (today's layers until step 7)                                                                             | Module `rust/modules/undo/`                                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Step records: how a step ended, what it made, folders (built)                                                     | `rules/`: the plan built from the records in reverse order, the reasons for what is left out, the limit, `UndoJob` |
| **Guarded operations:** a plan may carry a condition for each operation; the worker asks it right before the step | `api/`: `POST /jobs/:id/undo` with its list of what is left out                                                    |
| "Is it still the same item", for worker and preview                                                               | no `io/`: it reads through `JobRepository` and `RootResolver`                                                      |
| `undoes` and `undoable` of a job, and their columns, as the job list shows them                                   | contracts folder `modules/undo/`, and the web modules `undo` as planned                                            |

Its steps 2 (without the builder) and 3 need not wait for anything here. Its step 4 comes after the trial (step 1
below).

## 5. The order

Each step is one or a few commits on `dev`, with every check green and no change of behaviour: the conformance suite is
not touched. A step of moving starts when no other branch works in that domain, and is merged the same day. An old crate
exports what moved under its old name until its last user is changed, so a step need not touch all importers. Numbers
are estimates of moved and changed files, tests included.

| Step | Content                                                                                                                                                                      | Files | Size | After it one may stop with                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---- | ----------------------------------------------- |
| 0    | `domains.ts`: every source file belongs to a domain, and the table of section 1 is a test. Today's wrong imports are listed; the list may only get shorter. Script for sizes | 6     | S    | borders that are checked, nothing moved         |
| 1    | **Trial:** routes and a mode from outside, a public state document; plugin repositories as a module; `check:module-removal` learns Rust                                      | 80    | M    | one feature in one place, removable             |
|      | **Judge the trial** (below)                                                                                                                                                  |       |      |                                                 |
| 2    | Undo as a module (the work itself is in its own plan)                                                                                                                        |       | L    | the same                                        |
| 3    | `base`: ids, errors, shared ports, links, state files, routes, events                                                                                                        | 150   | L    | layers on a common base                         |
| 4    | `files`, after its 6 wrong imports                                                                                                                                           | 120   | M    | files and paths in one place                    |
| 5    | `settings`                                                                                                                                                                   | 30    | S    |                                                 |
| 6    | Untie jobs and plugins inside the layers (section 3)                                                                                                                         | 60    | L    | the knot is gone, whether or not anything moves |
| 7    | `jobs`, in four commits: rules, wire and api, io, worker                                                                                                                     | 280   | L    | plugins alone in the old crates                 |
| 8    | `plugins`; the crates `domain`, `application`, `core-api`, `adapters` and `job-runtime` are empty and go                                                                     | 260   | L    | the end state                                   |
| 9    | Renditions and text scans as modules, when they are worked on anyway: the content probe out of `GetFileHints`; a hook for other work in the pool and the worker              | 125   | L    |                                                 |

Leaves come first because a module may stand on the old layers. The base goes from the bottom up, because a new crate
cannot use an old one that uses it. A half moved core is a legal state: `RUST_CRATES` says for each old crate which
domains are left in it, and that list may only get shorter as well.

**The trial is a success when** the conformance cases pass unchanged, removal is proven, nothing in `rust/crates/` names
the module but its line in `server`, and the executable is at most 50 kB larger. If the extension points need a special
case for this one module, the form is wrong and is thought over before step 3.

**What the steps are worth.** Steps 0 to 2 give most of the use for new work: features in one place, and borders that
hold. Steps 3 to 8 make the rest readable the same way, for about 900 file moves. They bring no function, and `git log
--follow` is needed for older history. They need not be done in one go.

**Removal** (`pnpm check:module-removal <name>`): in its copy it also deletes `rust/modules/<name>/`, its three lines
and its entry, its contracts folder and conformance cases, generates the contracts again and runs clippy and all tests
of the workspace. For the always present domains nothing is proven by removal; their border is the compiler's.

## 6. The forms compared

|                         | Crate per domain, layers inside (recommended) | Folder per domain in each layer crate | Cargo features                                        |
| ----------------------- | --------------------------------------------- | ------------------------------------- | ----------------------------------------------------- |
| Places of one feature   | 1, and 3 lines and 1 entry                    | 4 or 5 folders, each with its list    | as the form under it, plus `cfg` lines                |
| Borders between domains | compiler                                      | a check on the sources                | none                                                  |
| Borders between layers  | a check on the sources                        | compiler                              | none                                                  |
| Compiled after a change | the domain and those above it                 | the layer crate and those above it    | each set of features apart                            |
| Size of the executable  | the same                                      | the same                              | up to 0.4 MB less for each module left out (estimate) |
| Tests                   | the same, in one crate for each domain        | as today                              | four switches make 16 combinations                    |
| Risk                    | the extension points; much code moves         | small                                 | builds nobody tested                                  |

The second form is the literal copy of the web's and the cheapest, but it keeps the spreading. **No part was found that
needs it.** Several crates for one domain, one for each layer, would let the compiler check both; with four domains and
four modules that is over 25 crates. Only wasmtime gets one of its own. Cargo features save little: the one large thing
to leave out is wasmtime, and the built-in thumbnails are a WebAssembly plugin. One build ships, with everything.

**Where a crate of its own would only add ceremony:** uploads, downloads and edits (they live in the coordinator and the
plan), described screens (474 lines of their own, while 29 files of the plugin system pass their messages on), the
desktop mode, and anything under about 300 lines. They are folders in their domain.

### For who adds a feature

|          | Today                                                                                                                                     | Then                                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Create   | files in `ports/`, `use_cases/`, a folder in `application`, one in `adapters`, `handlers/`, `mapping/`, maybe `wire/`, `composition/`     | `rust/modules/<name>/` with `rules/`, `api/`, `io/`, or a folder of that name in each layer of its domain |
| Register | `mod` and `pub use` lines in 8 to 10 files, `UseCaseDeps`, `UseCases`, `CoreDeps`, the arm of the route, `TestCore`, probes in two crates | a module: 3 lines and an entry in `RUST_CRATES`. In a domain: its routes and use cases in that crate      |
| Test     | in up to four crates                                                                                                                      | `cargo test -p fdash-<name>`, and its conformance cases                                                   |
| Remove   | by hand                                                                                                                                   | delete the folder and its lines                                                                           |

## 7. Measurements

### The parts that were looked at

"Own" files serve only the part. "Wiring" are other source files that name it (a text search, approximate where the name
is a common word). Lines are lines of code.

| Part                | Own files, lines | Own lines by crate                                                     | Wiring files | Size    | Verdict                              |
| ------------------- | ---------------- | ---------------------------------------------------------------------- | ------------ | ------- | ------------------------------------ |
| Plugin repositories | 18, 1566         | adapters 711, application 554, core-api 209, server 92                 | 17           | 0.36 MB | **Module, the trial**                |
| Renditions          | 17, 1682         | application 1018, adapters 503, core-api 125, domain 36                | 26           | 0.31 MB | **Module, after undo**               |
| Text scans          | 18, 2667         | application 1128, job-runtime 1100, adapters 272, core-api 167         | 18           | 0.25 MB | **Module, last**: needs two hooks    |
| Undo of jobs        | to come          | records built: 37 lines of its own, the rest inside the step records   |              |         | **Module on two mechanisms of jobs** |
| Described screens   | 6, 474           | application 375, adapters 50, core-api 49                              | 29           | 0.17 MB | Folder in `plugins`                  |
| Uploads             | 9, 1167          | application 857, core-api 190, domain 120                              | 43           | 0.27 MB | Folder in `jobs`                     |
| Downloads           | 8, 718           | application 366, job-runtime 164, domain 111, adapters 47, core-api 30 | 25           | 0.11 MB | Folder in `jobs`                     |
| Edits inside files  | 6, 1018          | job-runtime 415, domain 224, adapters 200, core-api 179                | 22           | 0.05 MB | Folder in `jobs`                     |
| Mounts of archives  | 15, 1419         | application 1043, adapters 363, domain 13                              | 71           | 0.22 MB | `files`, its providers `plugins`     |
| WebAssembly host    | 22, 2316         | wasm-host 1601, adapters 551, os 94, server 70                         | 28           | 0.98 MB | Own crate, part of `plugins`         |
| Desktop mode        | 8, 1120          | server 899, adapters 183, application 38                               | 9            | 0.32 MB | Folder in `server`, as today         |

The verdicts mean: a removable module, or a folder in an always present domain.

**What a feature costs today.** Source files in `rust/crates/*/src` (without generated ones) in the commit that brought
it:

| Commit                         | New | Changed | Changed tests of the crates |
| ------------------------------ | --- | ------- | --------------------------- |
| Plugin repositories `03466d1a` | 20  | 44      | 13                          |
| Text scans `943c1d5e`          | 20  | 30      | 8                           |
| Described screens `ab080d23`   | 7   | 31      | 11                          |
| Edits inside files `8ca915e4`  | 21  | 71      | 29                          |

A commit may hold more than the feature. Of the 44 files for repositories 17 are those that name it today and only pass
it on, and 4 are test fakes; most others are real changes of the core (a package now has an origin).

### What is in the executable

Release build for Windows as shipped (`+crt-static`), with the linker's map: 32,726,528 of 33,000,000 bytes, so 273 kB
are left. Of these, 31.66 MB could be assigned to the crate whose object file holds them; the rest is mostly the unwind
table (`.pdata`, 0.99 MB).

| Crates                                                             | MB    |
| ------------------------------------------------------------------ | ----- |
| fdash's own, with the generic code of others that they instantiate | 14.31 |
| wasmtime and its compiler (`cranelift-codegen` alone 5.2)          | 11.50 |
| HTTP client: `ureq`, `rustls`, `ring`, certificates, brotli, gzip  | 2.06  |
| SQLite                                                             | 1.65  |
| `regress`, `url`, `idna`, Unicode tables                           | 0.91  |
| HTTP server and tokio                                              | 0.51  |
| The rest: standard library, C runtime, YAML                        | 0.71  |

Of fdash's own 14.31 MB, by crate: adapters 4.71, core-api 2.44, server 2.22, application 1.63, contracts 1.15,
job-runtime 1.10, wasm-host 0.61, domain 0.30, os 0.09, json 0.05.

**The size of a part** in the table above is the sum of the symbols that name its Rust modules or its generated contract
types, code and data. It is an **estimate**: code inlined elsewhere is missing, generic code that names the part is
included. It is not what leaving the part out would save; that was not built. The three parts proposed as modules are
0.92 MB together, 3 percent. None owns a large dependency: plugin tasks need the HTTP client too.

**Build time** (release, 4 jobs, a busy machine): 300 s, of which the last step of the executable (thin LTO and link)
took 147 s and `cranelift-codegen` 109 s. More crates do not shorten that step.

## 8. When the size limit may be raised

The limit (`MAX_EXECUTABLE_BYTES`, 33 MB) is an alarm, not a wall. It has worked: `regex` cost 1.1 MB and was replaced
by a small file with `memchr` (2026-12-26). It should keep finding surprises without stopping features the owner wants.
Proposed rule:

1. **Who hits the limit finds out what grew,** by crate, against the last release. A script does it (`pnpm size:core`,
   from the linker's map as in section 7; part of step 0).
2. **fdash's own code of an approved feature may raise it,** in the same change, with a line in the decisions log that
   names feature and size. The new limit is the measured size plus 5 percent, rounded up to half a megabyte. With
   today's build that is 34.5 MB.
3. **A third-party crate that adds more than 0.5 MB** needs its alternatives measured and the owner's yes, whether or
   not the limit is reached. The same holds for an update of one.
4. **Never raised for** symbols left in, a second version of a crate, an unused Cargo feature of a dependency, or a size
   nobody can explain.
5. After a release the limit may also go down by the same formula.

Only 0.27 MB are left, so undo will probably reach the limit (estimate: 0.2 to 0.4 MB, as the other parts). The comment
beside `MAX_BYTES` says that the core may take half of the 62 MB of a staged runtime; 33 MB is more than half already,
so that sentence has to go. The staged runtime had 40.3 MB on 2026-12-24 and is far from its limit.

## 9. Rules that change

If the ADR is accepted. Steps 0 to 2 need only the rows marked "trial"; the others change with steps 3 to 8. The brief
only with the owner's approval.

| Place                                              | Today                                                                                  | Proposed                                                                                                                                                                                                                                                           |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AGENTS "Rust core", first point (trial)            | "One crate per layer in `rust/crates/`; who may depend on what is `RUST_CRATES`"       | "One crate per domain in `rust/crates/` and one per removable feature in `rust/modules/<name>/`, with the layers as folders inside (`rules/`, `wire/`, `api/`, `io/`, `worker/`). Only `fdash-server` depends on modules. Who may depend on what is `RUST_CRATES`" |
| AGENTS principle 1                                 | "executable and apps → adapters → application → domain"                                | "between domains: executable → modules → plugins → jobs → files → base; inside each: `api` and `io` → `rules`. `rules` contain no framework and no I/O"                                                                                                            |
| AGENTS "Features are modules", first point (trial) | "the server part, if any, stays small (a use case option and one function)"            | "the core's part is one crate `rust/modules/<name>/`, or a use case option and one function when it is that small"                                                                                                                                                 |
| AGENTS principles 5 and 6                          | "Storage formats ... belong to `fdash-adapters`"                                       | "belong to the `io/` of the domain or module whose data they are; only the server can open them (`StateOwner`)"                                                                                                                                                    |
| AGENTS principles 13 and 17 (17: trial)            | `JobCoordinator` (`fdash-application`); "a test of `fdash-core-api` asks every route"  | `fdash-jobs`; "a test of its domain or module asks every route under a deny-all policy"                                                                                                                                                                            |
| AGENTS "Additional rules" (trial for modules)      | mapping and handlers live in `fdash-core-api`; "a handler in `core-api/src/handlers/`" | "in the `wire/` and `api/` of the domain or module"                                                                                                                                                                                                                |
| AGENTS "Coding conventions" (trial for modules)    | ports in `rust/crates/application/src/ports/`                                          | "in the `rules/` of the domain that needs them; shared ones in `fdash-base`"                                                                                                                                                                                       |
| AGENTS "Repository layout", "Testing"              | the crates by layer                                                                    | the crates by domain, and `rust/modules/`                                                                                                                                                                                                                          |
| Brief 4 and 4.1                                    | the tree, the table of crates, the points on mapping, handling and modules             | the domains of section 1 and their one direction; the points as above                                                                                                                                                                                              |
| Brief 11.1 "Features are modules"                  | "one folder per side", three folders named                                             | add "`rust/modules/<name>/` when the core has a part of it"                                                                                                                                                                                                        |
| Brief 15.3, 15.4                                   | ports in `application`; `RUST_CRATES` keeps I/O out of `domain` and `application`      | ports in the domains; "an architecture test keeps I/O out of every `rules/`"                                                                                                                                                                                       |

What the principles want stays: rules without I/O, ports, plan before execution, one writer of the state, jobs in their
own processes, an access check in every use case. ADR-0043 says nothing against it; the plan of the rewrite
(`rust-plan.md`, section 2) is history then. The web side is not part of this plan.

### The words for AGENTS.md (steps 0 and 1)

To be applied with the merge. Everything else in the table waits for steps 3 to 8.

1. **"Repository layout"**, after the line of `server/` in the tree of `rust/`; the first line of that tree says "one crate per layer in
   `rust/crates/`, one per removable feature in `rust/modules/` (see "Rust core")":

   ```
   modules/<name>/  A feature of the core that can be removed, whole: its rules, routes and I/O (ADR-0056)
   ```

2. **"Rust core", first point**, instead of "One crate per layer in `rust/crates/`; who may depend on what is `RUST_CRATES` in
   `tooling/architecture/src/rust-workspace.ts`.":

   > One crate per layer in `rust/crates/` and one per removable feature in `rust/modules/<name>/` (ADR-0056), with the layers as folders
   > inside: `rules/` (no I/O), `wire.rs`, `api/`, `io/`, `worker/`. Only `fdash-server` depends on a module, no module on another, and
   > nothing else names one. Who may depend on what is `RUST_CRATES` and `RUST_MODULES` in `tooling/architecture/src/rust-workspace.ts`,
   > what a layer may name is `LAYERS` in `rust-layers.ts`.

3. **"Rust core", a new second point:**

   > Every file in `rust/crates/` belongs to a domain (`rust-domains.ts`): files, settings, jobs, plugins or the shared base. A domain uses
   > only those before it. The known exceptions are listed in `rust-domains.test.ts`; that list may only get shorter.

4. **"Features are modules", first point**, instead of "Nothing else holds feature code; the server part, if any, stays small (a use case
   option and one function).":

   > The core's part is one crate `rust/modules/<name>/` with one entry in `MODULES` (`server/src/modules.rs`), and its routes and wire types
   > are in the contracts folder; a use case option and one function need no crate. Nothing else holds feature code.

5. **"Features are modules", last point**, instead of "Removing it is deleting its folders, its registry lines and its e2e specs
   (`e2e/*-<name>.spec.ts`) and page objects (`e2e/pages/<name>-*.ts`);":

   > Removing it is deleting its folders, its registry lines, its e2e specs (`e2e/*-<name>.spec.ts`) and page objects
   > (`e2e/pages/<name>-*.ts`), and its conformance cases and harness files (`<name>*.ts`);

6. **Principle 17**, at the end: "a test of `fdash-core-api` asks every route under a deny-all policy
   (`rust/crates/core-api/tests/api/dispatcher.rs`), and each module asks its own with `route_problems`."
7. **"Additional rules", "Request handling ..."**, at the end of "A new route is a contract plus a handler in `core-api/src/handlers/` (or a
   stream handler in `core-api/src/streams/`)": ", or for a module a contract in its contracts folder plus a handler in its `api/`".
8. **"Coding conventions", ports**, after "Port interfaces of the core live in `rust/crates/application/src/ports/`": "; those only a module
   needs live in its `rules/`".
9. **"Commands"**: at `pnpm check:module-removal <name>` add "for a module with a part in the core it lints and tests the Rust workspace too",
   and a new line: "`pnpm size:core`: what the release build of the core consists of, by crate; `--compare` shows what grew (Windows,
   docs/releasing.md "When the core gets larger")."

## 10. Questions for the owner

Answered on 2026-12-26, "as recommended": yes to 1 and 2 as the direction, go for steps 0 and 1 (question 3), and the size rule
(question 4). Steps 3 to 8 are decided after the trial.

1. Are these the right domains, and are described screens and mounted archives right inside `plugins` and `files`?
   (Proposed: yes.)
2. Are text scans and renditions removable features? ADR-0031 names only the web's half of thumbnails. (Proposed: yes.)
3. Go for steps 0 and 1 now, and decide about steps 3 to 8 after the trial? (Proposed: yes.)
4. The size rule of section 8, and 34.5 MB when the limit is next reached? (Proposed: yes.)

## 11. Not verified

- The imports between domains come from a script that follows names in the text. The compiler may find more.
- Sizes of parts and numbers of files per step are estimates. Only the Windows build was measured, not Linux.
- Whether more crates make a rebuild after a change faster was not measured.

## 12. The trial

Steps 0 and 1 as built on 2026-12-26, on `f1633018`. Nothing a user or a plugin sees changed: the fingerprints of the APIs are the same,
and no expectation of a conformance case was changed. Two of its files were renamed after the module, and the small plugin that three files
share got a file of its own.

### Before and after

| What                                                         | Before                     | After                                                      |
| ------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------- |
| Files of the feature in the core                             | 18 in 4 crates, 10 folders | 25 with its tests, in 1 folder                             |
| Other source files of the core that name it                  | 17                         | 1 (`server/src/modules.rs`)                                |
| Lines that wire it in                                        | spread over those 17 files | 4: two `Cargo.toml`, `MODULES`, `RUST_MODULES`             |
| Tests of the feature                                         | in 4 crates                | `cargo test -p fdash-plugin-repositories`                  |
| Removal                                                      | by hand                    | `pnpm check:module-removal plugin-repositories`            |
| Debug build after a change of a rule, median of 5            | 9.7 s                      | 6.1 s                                                      |
| Debug build after a change of the download code, median of 5 | 9.2 s                      | 5.9 s                                                      |
| Building the feature's tests after a change of a rule        | 19.5 s (3 crates)          | 3.2 s (1 crate)                                            |
| Clean debug build                                            | 254.6 s                    | 254.8 s                                                    |
| `pnpm check` from nothing                                    | 1167 s                     | 1078 s                                                     |
| `pnpm check` when nothing changed                            | 37 s                       | 46 s                                                       |
| Executable (Windows, release)                                | 32,725.0 kB                | 32,861.2 kB, 136 kB more; about 50 kB after the look below |

The feature itself did not get smaller: about 1610 lines of code, 1566 before. The extension points cost 140 lines once (`core-api/src/modules.rs`,
`server/src/modules.rs`, `state_document.rs`), and 120 for tests. The next module pays none of them again as far as it needs only routes, a
process and a state file; what it uses of the core (`ModuleParts`) may have to grow by a few fields. The change touched 41 source files of the old crates, 36 changed and 5 new, most of them to take the feature out.

The times are from a machine with 4 build jobs that other agents used too. The builds after a change were measured in turns, so both sides
had the same load; single values vary by up to a factor of two. The two runs of `pnpm check` from nothing were not at the same time, so treat
their difference as noise.

### Against the criteria of section 5

| Criterion                                       | Result                                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| The conformance cases pass unchanged            | Yes                                                                                                                     |
| Removal is proven                               | Yes: types, unit and web suites, clippy and all Rust tests pass without it. The conformance suite is not run without it |
| Nothing else in `rust/crates/` names the module | Yes. The generated contracts keep its types while its contracts folder exists                                           |
| No extension point is made for this one module  | Yes, but `ModuleParts` hands over three things of plugins that a module like undo does not need                         |
| The executable is at most 50 kB larger          | Not at first: 136 kB. After the look below about 50 kB                                                                  |

**Why it was larger.** Its code moved from three crates into a fourth (440 kB there, 308 kB less in the others), and a crate has its own copies
of generic code that the others have too. A look at the symbols found the cheap part: derived `Debug` code that nobody calls. A
port asks for `Debug`, so whoever implements one with a link or a stored format inside got the code to print queues, windows, schemas and
the engine of regular expressions, once for each crate. `StreamTransport` and `VersionedFormat` now print only their name, which takes 86 kB off
the executable: 54 in the module, the rest in the older crates. What is left twice are 14 kB in many small pieces, not worth more work.
So the module costs about 50 kB (136 less 86; the old layout was not built again with the same change, which would have saved a part of it too).

After the rebase onto the plugin windows, which brought about 46 kB, the executable has 32,821 kB, so 179 kB are left to the limit. Undo may still
reach it; the rule of section 8 would then raise it to 35 MB.

### Harder than planned

- **Two guarantees of the compiler became tests,** as announced: a route without a handler (`every_route_is_served_once`) and a use case without
  an access check (`route_problems`, which a check of the sources demands).
- **More had to become public** than a state document: the macro `stored_object!`, `VersionedFormat` and the lists of `stored`.
  They are now an interface between crates.
- **The contracts were tied together,** too: `routes` takes the routes of modules, and the generator had to learn that a group of routes is no
  constant.
- **Proving the removal** needed most of the tries. Cargo refuses `modules/*` without a folder, so modules are members only because the server depends on them,
  and tests that start a plugin host may read only below the copy.
- **The check of the layers is weaker than the compiler.** It reads text, and it took several rounds to be rid of wrong findings. It knows
  `use` and paths, not what a macro makes.
- **The base is not clean.** `ModuleParts` in `fdash-core-api` names ports of plugins. It is one of the 30 wrong imports and has to move up when
  plugins become a crate.
- Not needed and so not built: events, timers, something to do at the end, streams, work in a job's process. Undo needs none of them either.
  Renditions and text scans do.

### What it says about steps 3 to 8

- **For new features the trial is enough.** The gain is the one folder, the one line and the faster round of a change, and steps 0 to 2 give it.
- **The wrong imports are few and known:** 30 imports, 17 of them jobs that name plugins. The compiler would need them all solved; the list lets
  one do it when a file is touched anyway.
- **The steps that move the domains pay less.** They would make a rebuild after a change faster where many crates stand on the changed one, but
  the trial does not measure that. Each crate more costs size, though old crates go at the same time.
- **Extraction from the layers is more work than writing a module from the start:** 41 files of the old crates for 18 of the feature.

| Step                      | Estimated    | After the trial                                                                                       |
| ------------------------- | ------------ | ----------------------------------------------------------------------------------------------------- |
| 0 and 1                   | 86 files     | 127 files, a quarter of them documents and tools                                                      |
| 2, undo                   | L            | unchanged; `ModuleParts` has to hand over the job repository, the plans and the roots too             |
| 3, `base`                 | 150, L       | 200, L: handlers, stored state and `ModuleParts` have to be cut, and every module changes its imports |
| 4 and 5, files, settings  | 150, M and S | the same; 4 wrong imports lead from `base` to files and 4 from files upwards                          |
| 6, jobs and plugins       | 60, L        | the same and the most useful of them; it can be done without moving anything                          |
| 7 and 8, jobs, plugins    | 540, L       | 650, L: fakes, probes and seeds of the tests move too, which the estimate did not count               |
| 9, renditions, text scans | 125, L       | the same, plus the hooks that the trial did not need                                                  |

The right column is an estimate as the left one, only with one case behind it.

**Recommendation:** go on with undo as a module and build every further feature like that. Do step 6 a piece at a time when jobs or plugins are
worked on. Decide about 3, 4, 5, 7 and 8 again after undo; nothing found here makes them urgent.

### Not verified

- Linux: size and build times were measured on Windows only.
- The conformance suite was not run on the core without the module.
- That the next crate costs about as much size as this one.
