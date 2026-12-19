# Status

**Current:** M0, phase B step 1 (architecture foundation) implemented; next is step 2 (architecture
review), then step 3 (stop for the owner). See [m0-plan.md](m0-plan.md).
**Done milestones:** none.

## To confirm afterwards

Decisions taken without the owner that the owner should confirm or change.

| ID  | Decision                                                                             | Reason                                                    | Alternatives considered                         | Recommendation                          | Confidence  | Cost to change                    |
| --- | ------------------------------------------------------------------------------------ | --------------------------------------------------------- | ----------------------------------------------- | --------------------------------------- | ----------- | --------------------------------- |
| C-1 | TypeScript 6.0.3 instead of 7.1.2 (ADR-0001)                                         | typescript-eslint 8.76 supports `<6.1` only               | TS 7 outside the peer range                     | Keep until typescript-eslint supports 7 | high        | low (version bump)                |
| C-2 | `CancellationSignal` port instead of `AbortSignal` in ports                          | `AbortSignal` is a host API, forbidden in pure layers     | Allow DOM/Node types in application             | Keep                                    | high        | low (adapters wrap `AbortSignal`) |
| C-3 | `VfsProvider.list` returns `DirectoryListing` with unsupported entries (port change) | Q2 A: unsupported names must be shown, not dropped        | Plain `Entry[]` plus a separate warning channel | Keep                                    | high        | medium (port, contract, UI)       |
| C-4 | Flat WebSocket message union on `type`                                               | Simplest exhaustive handling on both sides                | `{ type, payload }` envelope                    | Keep                                    | medium      | low before M1 ships               |
| C-5 | Config key `plans.maxWriteFileKilobytes` (default 1024)                              | Brief gives a limit but no key                            | `maxWriteFileBytes` in yaml                     | Keep (readable unit)                    | medium      | low                               |
| C-6 | Own route layer instead of `fastify-type-provider-zod` (ADR-0008, OQ-1)              | Contract table is the single source; no swagger peer      | The library from the brief                      | A in OQ-1                               | medium-high | low                               |
| C-7 | `tsc -b` instead of tsup (ADR-0009, OQ-2)                                            | One compiler; no bundling needed for Node                 | tsup                                            | A in OQ-2                               | medium-high | low                               |
| C-8 | Tailwind, Zustand and i18next wiring deferred to M1                                  | Not needed for the roots slice; avoids unused code (Knip) | Add now                                         | Add in M1 with the real layout          | high        | none                              |

## Open questions

See [open-questions.md](open-questions.md): OQ-1 (route layer), OQ-2 (tsc or tsup). Neither blocks
work; defaults are in place.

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
