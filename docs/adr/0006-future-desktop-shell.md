# ADR-0006: Future desktop shell (Electron) and deployment-agnostic plugins

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

The web application is the priority. A desktop application is a future vision (brief section 14);
v1 must not block it.

## Decision

A future desktop app uses **Electron**, because it contains a real Node.js runtime: the core,
workers, plugin hosts, `node:sqlite` and `fork` IPC run unchanged. The UI talks to the core only
through the `CoreClient` port, so Electron provides an `IpcCoreClient` instead of `HttpCoreClient`.
The core is created by `createCore()` (`packages/core-api`), independent of the Fastify transport,
so a desktop composition root can reuse it. Plugins depend only on the SDK and never
on the deployment (no env vars, OS paths or `process.cwd()` in plugin code; enforced by lint rules).

## Alternatives considered

- Tauri: the Node core would run as a separate sidecar process.
- Deno Desktop: experimental; Node compatibility of `fork` IPC and native modules unproven.
- React Native desktop, Avalonia: a second UI or a different language.

## Consequences

- `node:sqlite` availability in Electron's Node build must be confirmed when desktop work starts.
- Amendment 2026-12-22 (OQ-3 A, owner decision): the request handling that is not HTTP-specific
  (validation against the contracts, identity resolution, idempotency keys, DTO mapping, response
  validation, error bodies, the event protocol) lives in `packages/core-api` (`createCoreApi`), not
  in `apps/server`. The desktop app therefore needs no local HTTP port: its main process wires the
  core with `createCore` and `createCoreApi` and adds an IPC transport adapter that calls
  `CoreApi.handle(routeName, request, meta)` for JSON routes, `prepare` and `streams` for byte
  routes (bytes over a binary channel, ADR-0014) and opens an `EventSession` per window; the
  renderer's `IpcCoreClient` speaks to that adapter. `docs/architecture.md` "Boundaries and
  conventions" lists what such an adapter provides.
- Docker and Linux assumptions stay in adapters and Docker files only.
