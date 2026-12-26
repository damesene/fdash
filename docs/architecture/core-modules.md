# Modules of the core

Part of the [architecture overview](../architecture.md). The web side of a module: [Features are modules](modules.md).

## What it consists of

A module with more in the core than a use case option is a crate `rust/modules/<name>/` (ADR-0056). The first is
`fdash-plugin-repositories`.

| Inside    | What                                                                                | May use                                                  |
| --------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `rules/`  | Rules, use cases and the ports they need. No I/O.                                   | `fdash-domain`, `fdash-application`, `fdash-json`        |
| `wire.rs` | What maps between rules and wire types for both `api/` and `io/`                    | `rules/`, `fdash-contracts`, `fdash-core-api`            |
| `api/`    | One handler for each route, and the mapping of its DTOs                             | `rules/`, `wire.rs`, `fdash-contracts`, `fdash-core-api` |
| `io/`     | The implementations of the ports, its state file, what runs in a process of its own | `rules/`, `wire.rs`, `fdash-adapters`, `fdash-os`        |
| `worker/` | What runs in a job's process (no module has one yet)                                | `rules/`, `wire.rs`, `io/`                               |
| `lib.rs`  | `pub static MODULE`, the only public item                                           | everything above                                         |

- **What it gives the core** is a `CoreModule` (`fdash-core-api` `modules.rs`): its name, `connect`, which takes the `ModuleParts` of the
  start (state folder, executable, launcher, clock, access, plugins) and answers its routes, and optionally a `ModuleProcess`, an argument with
  which the executable runs code of the module instead of the server.
- **Wired in** with one entry in `MODULES` (`server/src/modules.rs`), a line in `rust/Cargo.toml` and in `server/Cargo.toml`, and one in
  `RUST_MODULES` (`tooling/architecture/src/rust-workspace.ts`) that names the third-party crates it may use. Nothing else in `rust/crates/` names it.
- **Contracts** are in `packages/contracts/src/modules/<name>/`; its routes join the API in `MODULE_ROUTES` (`modules/registry.ts`).
- **State:** a file of its own through `StateDocument` (`fdash-adapters` `server/`), with a version and migrations as every other.
- **Checked by:** `rust-workspace.test.ts` (only the server depends on modules, and they not on each other), `rust-layers.test.ts` (the table above,
  each forbidden pair proven), `every_route_is_served_once` in `server/src/modules.rs`, and a test in the module that runs
  `route_problems` over its routes: under a deny-all policy each is refused and touches nothing, and with an allowing one each works.

## Adding one

The examples are for undo (`undo-jobs-plan.md` and section 4 of `core-modules-plan.md` in `docs/progress/`), which comes next. Copy the form of
`rust/modules/plugin-repositories/`; leave out the folders you do not need.

1. **Is it a module?** Only if the app works without it (ADR-0031) and nothing else depends on it. What decides about the files of a job stays
   in the domain: undo's records and the condition of an operation belong to jobs, the plan that takes a job back to the module.
2. **Contracts:** `packages/contracts/src/modules/undo/` with its schemas, its routes (`undoRoutes`: `POST /jobs/:id/undo`) and an `index.ts` that exports
   both; a line in `modules/index.ts`, and in `modules/registry.ts` the import and `...undoRoutes` in `MODULE_ROUTES`. Then `pnpm gen:rust-contracts`
   and `pnpm api:update`: a new route is a new version of the API (ADR-0048).
3. **The crate:** `rust/modules/undo/` with `Cargo.toml` and `src/lib.rs`, whose `MODULE` has the name, `process: None` and `connect`. Everything
   else is `pub(crate)`.
4. **Wire it in:** `fdash-undo` in `rust/Cargo.toml` and `server/Cargo.toml`, `&fdash_undo::MODULE` in `MODULES`, its line in `RUST_MODULES`, and the
   crate among our own in `rust/deny.toml` (`licenses.test.ts` asks for it, CI checks the licences).
5. **`rules/` first,** with its tests: use cases that take the caller and ask `AccessPolicy` before anything else, over ports of
   `fdash-application` or its own. Undo reads through `JobRepository` and the roots and answers a plan; it needs no `io/`.
6. **What `connect` gets:** when `ModuleParts` lacks a port of the core, add a field there and where the server fills it
   (`module_routes` in `composition/start_core.rs`). A port, never something made for one module. Undo needs the jobs, the plans and the roots.
7. **`api/`:** a handler for each route, `ModuleRoute::new(RouteName::UndoJob, …)`. Ids, requests and answers are checked against the contract around it.
8. **`tests/access.rs`:** `route_problems` with a request for each route that works on the seeded core. The architecture test demands it.
9. **Conformance:** `tooling/conformance/src/cases/undo*.conformance.ts`, helpers in `harness/undo*.ts`; the names decide what goes with the module.
   So rename what stays: `undo-records` there, a case and a helper, tests what jobs record and is not part of the module.
10. **The web side,** the documents, and at the end `pnpm check:module-removal undo`.

A module cannot yet send events, serve bytes, run from time to time or do work in a job's process. The first that needs one of these adds the
extension point to `CoreModule`, for every module and without its name.

**Size.** A crate has its own copies of the generic code it uses, about 50 kB for the first module. A type that holds much, such as a link or a
schema, prints only its name (`finish_non_exhaustive`): a port asks for `Debug`, and a derived one brings the code for all it holds into every crate that
implements the port. `pnpm size:core` shows the size by crate; when the executable meets its limit: docs/releasing.md "When the core gets larger".
