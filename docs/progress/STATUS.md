# Status

**Current:** M0, phase B step 2 (architecture review) done: review, fixes, recheck and fixes after the
recheck; next is step 3 (stop for the owner). See [m0-plan.md](m0-plan.md) and
[architecture-review.md](architecture-review.md).
**Done milestones:** none.

## To confirm afterwards

Decisions taken without the owner that the owner should confirm or change.

| ID   | Decision                                                                                                                                             | Reason                                                                                 | Alternatives considered                         | Recommendation                          | Confidence  | Cost to change                    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------- | ----------- | --------------------------------- |
| C-1  | TypeScript 6.0.3 instead of 7.1.2 (ADR-0001)                                                                                                         | typescript-eslint 8.76 supports `<6.1` only                                            | TS 7 outside the peer range                     | Keep until typescript-eslint supports 7 | high        | low (version bump)                |
| C-2  | `CancellationSignal` port instead of `AbortSignal` in ports                                                                                          | `AbortSignal` is a host API, forbidden in pure layers                                  | Allow DOM/Node types in application             | Keep                                    | high        | low (adapters wrap `AbortSignal`) |
| C-3  | `VfsProvider.list` returns `DirectoryListing` with unsupported entries (port change)                                                                 | Q2 A: unsupported names must be shown, not dropped                                     | Plain `Entry[]` plus a separate warning channel | Keep                                    | high        | medium (port, contract, UI)       |
| C-4  | Flat WebSocket message union on `type`                                                                                                               | Simplest exhaustive handling on both sides                                             | `{ type, payload }` envelope                    | Keep                                    | medium      | low before M1 ships               |
| C-5  | Config key `plans.maxWriteFileKilobytes` (default 1024)                                                                                              | Brief gives a limit but no key                                                         | `maxWriteFileBytes` in yaml                     | Keep (readable unit)                    | medium      | low                               |
| C-6  | Own route layer instead of `fastify-type-provider-zod` (ADR-0008, OQ-1)                                                                              | Contract table is the single source; no swagger peer                                   | The library from the brief                      | A in OQ-1                               | medium-high | low                               |
| C-7  | `tsc -b` instead of tsup (ADR-0009, OQ-2)                                                                                                            | One compiler; no bundling needed for Node                                              | tsup                                            | A in OQ-2                               | medium-high | low                               |
| C-8  | Tailwind, Zustand and i18next wiring deferred to M1                                                                                                  | Not needed for the roots slice; avoids unused code (Knip)                              | Add now                                         | Add in M1 with the real layout          | high        | none                              |
| C-9  | Plan validation compares paths with the root's case sensitivity (`pathKey`, `pathContains`; review F-05)                                             | Overwrite risk on APFS, NTFS, SMB                                                      | Exact comparison                                | Keep                                    | high        | low                               |
| C-10 | Worker protocol: provider union for roots, no roots for plugin tasks, partial files as VfsPaths checked by `isPartialFileFor` (F-02, F-06, ADR-0010) | A worker could make the server delete any file; plugin code saw OS paths               | `tempPath` as an OS path                        | Keep                                    | high        | low before M3                     |
| C-11 | `VfsProvider`: `WriteOptions` with mtime and mode, `symlink`, `dispose`; `sameDevice` moved to `RootRegistry` with `renameAcrossRoots` (F-03)        | M3 copy semantics and remote providers                                                 | Add in M3                                       | Keep                                    | medium-high | medium                            |
| C-12 | `PluginHostPool` port beside `PluginGateway`; plugin coordinator in application (F-04, ADR-0011)                                                     | Shared host must be adapter-only                                                       | Policy in the host adapter                      | Keep                                    | medium-high | low before M5                     |
| C-13 | `IdentityProvider.identify` is async and receives all header values; `/health` skips identity (F-08, F-09, F-12)                                     | Token or user-store providers; ambiguous headers; health check under a strict provider | Sync, flattened headers                         | Keep                                    | high        | low                               |
| C-14 | `JobListFilter.owner` is required (`{ id }` or `"all"`) (F-22)                                                                                       | A use case cannot forget the owner filter                                              | Optional `ownerId`                              | Keep                                    | high        | low                               |
| C-15 | File times may be negative (`FileTimeSchema`) (F-13)                                                                                                 | Pre-1970 files would fail validation                                                   | Non-negative                                    | Keep                                    | high        | low                               |
| C-16 | `CoreClientError` has no HTTP status (F-11)                                                                                                          | Transport-neutral port for Electron                                                    | Optional `httpStatus`                           | Keep                                    | medium      | low                               |
| C-17 | `adapters-node` has a `./server` entry for persistence, importable only by `apps/server` (rule `single-writer`, F-14)                                | Enforce one writer instead of a convention                                             | Convention only                                 | Keep                                    | high        | low                               |

## Open questions

See [open-questions.md](open-questions.md): OQ-1 (route layer), OQ-2 (tsc or tsup), OQ-3 (where
the transport-neutral core API lives, review F-01), OQ-4 (plugin install confirmation in the API),
OQ-5 (interrupted plugin tasks across a plugin upgrade). None blocks work; defaults are in place.

## Manual verification

Roots overview through the whole stack (from the repository root, after `pnpm install`):

1. `pnpm build`
2. `mkdir -p ~/fdash-demo && FDASH_CONFIG=/nonexistent FDASH_ROOTS="demo=$HOME/fdash-demo" FDASH_WEB_DIR=apps/web/dist node apps/server/dist/main.js`
3. Open `http://127.0.0.1:8080/`: the page shows "fdash" and one button "demo".
4. `curl -s http://127.0.0.1:8080/api/v1/health` returns `{"status":"ok","version":"dev"}`.
5. `curl -s http://127.0.0.1:8080/api/v1/nope` returns 404 with `{"error":{"code":"NOT_FOUND",...}}`.

Docker:

1. `docker build -t fdash:dev .`
2. `docker run --rm -p 127.0.0.1:8080:8080 -e FDASH_ROOTS=media=/data/media -v /some/dir:/data/media fdash:dev`
3. `curl -s http://127.0.0.1:8080/api/v1/health` returns OK; the log warns that fdash has no
   authentication and must run behind an authenticating proxy.
