# ADR-0056: The core is divided by domain, with the layers inside

- **Status:** Accepted for steps 0 to 2 of the [plan](../progress/core-modules-plan.md) and for the size rule (owner, 2026-12-26): the check of
  the domains, plugin repositories as the trial module, undo as a module, and point 9. **Open** are steps 3 to 8, so points 1 to 6 as far as they
  concern the crates that exist today; the owner decides after the trial.
- **Date:** 2026-12-26

## Context

The core has one crate per layer (ADR-0043). That keeps I/O out of the rules, but a feature is spread over the crates:
plugin repositories are 18 files in four crates and are named in 17 more, and the commit that brought them changed 44
existing source files. Nothing checks the borders between subjects: files, jobs and plugins use each other in circles.
On the web side a feature is one folder per package with one line each (ADR-0031).

The owner finds a division by domain better, because it is more readable, scales better and can be made of modules
(2026-12-26). A whole feature should stand in one place. They asked neither for separate executables nor for loadable
libraries.

## Decision

1. **One crate per domain.** Always present are `files`, `settings`, `jobs` and `plugins` in `rust/crates/`. A removable
   feature is a crate in `rust/modules/<name>/`: plugin repositories, undo, renditions, text scans. Core or feature is
   decided as in ADR-0031. What is small or cannot be cut off is a folder in its domain.
2. **Dependencies between them go one way:** `fdash-server`, modules, `plugins`, `jobs` and `settings`, `files`, `base`.
   Modules do not use each other, and only the server knows them. The compiler and `RUST_CRATES` enforce it.
3. **The layers are folders inside each crate:** `rules/` (rules, use cases, ports; no I/O), `wire/`, `api/`, `io/`, and
   `worker/` for code in a job's process. A test on the sources enforces that `rules/` names none of the others and that
   dependencies point to it.
4. **Shared stay:** `json`, the generated `contracts`, `os` as the only crate with `unsafe` code, and `base` with
   process links, state files, the one database connection, routes and events. The base names no domain; domains and
   modules hand their routes, events, process modes and timers to it through the same extension points.
5. **Jobs do not know plugins.** Jobs define ports for "who runs an operation or a task", and plugins implement them, in
   the server and in the worker.
6. **One writer of the state stays guaranteed by the compiler:** opening the database or a state file needs a value that
   only the server's start makes. Each domain owns its tables; the list of migrations stays one, as the file is one.
7. **Conversion in steps on `dev`,** each a move without a change of behaviour with every check green: a check that
   knows the domains, plugin repositories as a trial, undo as a module, then `base`, `files`, `settings`, the knot
   between jobs and plugins, `jobs`, `plugins`. One may stop after each. After the trial it is decided whether to go on.
8. **One build ships.** No Cargo features. `pnpm check:module-removal` proves that a module can go.
9. **The size limit of the executable is an alarm.** Own code of an approved feature may raise it, with its size in the
   decisions log, to the measured size plus 5 percent, rounded up to half a megabyte. A third-party crate that adds more
   than 0.5 MB needs the owner's yes.

Measurements, folder trees, the hard places, the steps and the wording of the changed rules are in the
[plan](../progress/core-modules-plan.md).

**Built** (2026-12-26): steps 0 and 1. The domains are a table with a test (`rust-domains.ts`), whose list of 30 wrong imports may only
get shorter. `rust/modules/plugin-repositories/` is the first module. What the trial showed is in section 12 of the plan.

## Alternatives considered

- **A folder per domain inside each layer crate.** Cheaper, but a feature stays spread over four or five folders, and no
  part was found that needs it.
- **Only optional features as modules, the rest by layers.** This is the state after step 2 and a legal place to stop.
  The core would have two forms, and the base would stay as hard to read as it is.
- **A crate for each layer of each domain.** The compiler would check both directions, with more than 25 crates.
- **Cargo features.** Each switch doubles the combinations to test, for at most about 0.4 MB each (estimate).
- **A database file for each domain.** A cleaner cut, but it moves users' data for no gain to them.

## Consequences

- A feature is read, tested and removed in one place, with one folder more in the contracts and one or two on the web
  side.
- Borders between domains are checked by the compiler for the first time. Those between layers are checked by a text
  test instead of the compiler, which is weaker.
- That every route has a handler, every event is sent and every use case asks for access is found by tests, no longer by
  the compiler. For routes and access this holds since step 1; events of modules do not exist yet.
- About 900 files move. Older history needs `git log --follow`, and a branch that works in a domain has to be merged
  before the domain moves.
- The executable does not get smaller, and the release build not faster: its last step is half of its time.
- If accepted, AGENTS.md (principles 1, 5, 6, 13 and 17, "Rust core", "Features are modules", ports, mapping, layout)
  changes with the steps, and the brief in 4, 4.1, 11.1, 15.3 and 15.4 with the owner's approval.
