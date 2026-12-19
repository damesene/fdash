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
The core is created by `createCore()` (`apps/server/src/core/bootstrap.ts`), independent of the
Fastify transport, so a desktop composition root can reuse it. Plugins depend only on the SDK and never
on the deployment (no env vars, OS paths or `process.cwd()` in plugin code; enforced by lint rules).

## Alternatives considered

- Tauri: the Node core would run as a separate sidecar process.
- Deno Desktop: experimental; Node compatibility of `fork` IPC and native modules unproven.
- React Native desktop, Avalonia: a second UI or a different language.

## Consequences

- `node:sqlite` availability in Electron's Node build must be confirmed when desktop work starts.
- Docker and Linux assumptions stay in adapters and Docker files only.
