# ADR-0001: Stack and versions

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Brief section 3 fixes the stack and asks for the latest stable version of each tool at M0, pinned
through the lockfile and recorded here. It also asks to confirm that the chosen Node LTS ships a
usable `node:sqlite`.

## Decision

Runtime and tooling, pinned exactly (`.npmrc` has `save-exact=true`, `engine-strict=true`):

| Area                      | Package                                   | Version                                                                   |
| ------------------------- | ----------------------------------------- | ------------------------------------------------------------------------- |
| Runtime                   | Node.js (LTS)                             | 26.15.0 (bundled SQLite 3.54.1)                                           |
| Package manager           | pnpm                                      | 12.29.0 (installed with npm; corepack is no longer bundled since Node 25) |
| Monorepo tasks            | turbo                                     | 2.11.17                                                                   |
| Language                  | typescript                                | 6.0.3 (see below)                                                         |
| Validation                | zod                                       | 4.6.7                                                                     |
| HTTP                      | fastify, @fastify/static                  | 5.12.10, 11.0.0                                                           |
| Logging                   | pino                                      | 10.4.0                                                                    |
| Config parsing            | yaml                                      | 2.9.1                                                                     |
| Frontend                  | react, react-dom                          | 19.3.1                                                                    |
| Server state              | @tanstack/react-query                     | 5.108.9                                                                   |
| Web build                 | vite, @vitejs/plugin-react                | 8.4.4, 6.3.1                                                              |
| Tests                     | vitest, fast-check, @playwright/test      | 5.1.2, 5.0.1, 1.66.1                                                      |
| Lint and format           | @biomejs/biome, eslint, typescript-eslint | 2.6.11, 10.17.0, 8.76.0                                                   |
| Architecture, unused code | dependency-cruiser, knip                  | 18.9.1, 6.57.0                                                            |

Libraries the brief names for later milestones (`@fastify/websocket`, chokidar, Zustand, TanStack
Virtual, shadcn/ui, Tailwind CSS, dnd-kit, i18next, memfs, Testing Library) are added, at their latest
stable version, in the milestone that first uses them, and recorded in this table then.

**TypeScript 6.0.3, not 7.x.** TypeScript 7.1.2 is the latest release, but typescript-eslint 8.76
declares the peer range `<6.1`, so the type-aware ESLint rules required by the brief would run on an
unsupported compiler. 6.0.3 is the newest version inside that range. Upgrade when typescript-eslint
supports 7.

**`node:sqlite` probe** (`packages/adapters-node/src/persistence/sqlite/sqlite-database.test.ts`, timing in `sqlite-database.perf.test.ts`):
loads without an experimental warning on Node 26.15.0, WAL mode, `BEGIN IMMEDIATE` transactions with
rollback on error and upserts work. 20,000 step rows written in 40 transactions of 500 took about
80 ms on the development machine (3 runs: 77, 81, 84 ms). No fallback to `better-sqlite3` is needed.
Electron's availability of `node:sqlite` is checked when desktop work starts (ADR-0006).

## Alternatives considered

- TypeScript 7.1.2 with typescript-eslint outside its peer range: rejected, an unsupported combination
  in the check that guards promise handling.
- `better-sqlite3`: a native addon to compile, unnecessary since `node:sqlite` is usable.

## Consequences

- Every dependency upgrade is a deliberate change of this table.
- Workspace packages publish TypeScript source through the custom export condition `@fdash-app/source`
  (used by Vitest, Vite and `node --conditions=@fdash-app/source` in development) and compiled `dist`
  for production. How `dist` is produced is ADR-0009.
