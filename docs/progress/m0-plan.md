# M0 plan: foundation

Status: in progress. Step 1 implemented; step 2 (architecture review) next.

M0 is split in two by the owner's instructions:

- **Step 1 (architecture foundation)**: everything the rest stands on. Ends with an architecture
  review (step 2) and a stop for the owner (step 3).
- **Step 4 (rest of M0)**: whatever is left of M0 after the owner says "continue".

## Acceptance criteria (brief section 16)

- [ ] `pnpm check` is green.
- [ ] The violation fixtures make the architecture check fail (one test case per forbidden category).
- [ ] `docker build` succeeds.
- [ ] `GET /api/v1/health` returns OK (from the built image).

## Step 1 work items

| #   | Item                                                                                                                                                                                                                          | Status |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Monorepo (pnpm, Turborepo), shared tooling (tsconfig, Biome, ESLint type-aware, dependency-cruiser, Knip, Vitest), `pnpm check`, CI, every package of section 4 with `src/index.ts`                                           | done   |
| 1a  | dependency-cruiser rules mirroring table 4.1 plus deep-import and browser-I/O rules; generated violation fixtures, one per forbidden category, plus a positive control                                                        | done   |
| 2   | Domain: `Result`, `DomainError`, ids, `EntryName`, `VfsPath`, `Root`, `Entry`, `Operation`, `Plan`, `PlanBuilder`, `PlanValidator`, `Job` state machine, `JobStep`, identity; property tests for path parsing and transitions | done   |
| 3   | All ports of section 6.1 (plus `WorkerPool`, ADR-0007) with full TSDoc; in-memory fakes for the ports needed up to M3                                                                                                         | done   |
| 4   | zod contracts for M1 to M3 boundaries (HTTP, WebSocket, worker IPC, `fdash.yaml`); plugin manifest and RPC as M5 drafts                                                                                                       | done   |
| 5   | `apps/server`: core bootstrap separated from Fastify transport; `web-core` skeleton (workspace model, `CoreClient` port, command registry)                                                                                    | done   |
| 6   | Probes with tests and ADR entries: worker spawn through `ProcessLauncher` (IPC, group kill, exit on parent disconnect); `node:sqlite` (WAL, transactions, bulk step writes); Node permission model                            | done   |
| 7   | Thin slice through all layers: web UI → `CoreClient` → HTTP → `ListRoots` → `RootRegistry` → adapter                                                                                                                          | done   |
| 8   | ADR-0001 to ADR-0007, `docs/architecture.md`, `AGENTS.md`, `CLAUDE.md`                                                                                                                                                        | done   |
| 9   | Dockerfile skeleton, `docker build`, health check                                                                                                                                                                             | done   |

## Key technical choices (details in ADR-0001)

- Node 26 LTS (`node:sqlite` and `crypto.randomUUIDv7` built in, permission model with `--allow-net`).
- TypeScript 6.0: typescript-eslint does not support TypeScript 7 yet (peer range `<6.1`).
- Packages are compiled with `tsc -b` (project references). Each package exports `src/index.ts`
  under a custom `@fdash/source` condition for Vitest and Vite, and `dist/` for Node.
- `erasableSyntaxOnly` and `verbatimModuleSyntax`, so source files also run under Node type stripping.
- Hand-written SQL on `node:sqlite`: stable Drizzle has no `node:sqlite` driver.

## Risks

| Risk                                                                         | Mitigation                                                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| pnpm 12 and TypeScript 6 defaults differ from what I know                    | Verify each config against the installed tool; record surprises in the decisions log. |
| Process-group kill and disconnect behaviour differ between environments      | Probe tests with real processes, run repeatedly.                                      |
| `pnpm check` gets slow (type-aware ESLint, Knip)                             | Measure after setup; Turborepo cache; keep the target under 2 minutes.                |
| Docker build needs pnpm without corepack (Node 25+ no longer ships corepack) | Install the pinned pnpm with npm in the build stage.                                  |

## How acceptance is verified

- `pnpm check` locally and in CI.
- Architecture tests generate a violating file for every forbidden category and assert that the
  checker reports the expected rule; a positive control asserts allowed imports pass.
- `docker build -t fdash:dev .`, then `docker run` and `curl /api/v1/health`, both locally and in CI.
