# ADR-0011: Plugin coordination in the application layer

- **Status:** Accepted (owner delegation, 2026-12-20)
- **Date:** 2026-12-19

## Context

Brief 8.4 and 8.10 define lazy activation, idle shutdown, crash backoff and auto-disable, and require
that a shared plugin host be possible by replacing an adapter only. The `PluginGateway` port only
exposed calls, so this policy would have ended up inside the per-process adapter, and a shared-host
adapter would have to duplicate it (architecture review F-04).

## Decision (proposed, ports in place)

Mirror ADR-0007:

- A plugin coordinator in `packages/application` owns activation on activation events, idle timers,
  crash counting, backoff, auto-disable (persisted through `PluginStateRepository`) and stopping a
  plugin on disable. It implements `PluginGateway`, the facade use cases call.
- The `PluginHostPool` port (process mechanics only) thinks in plugins, not processes: `activate`
  loads a plugin into a host (starting one when needed), `call` forwards calls with a timeout,
  `release` deactivates one plugin and stops a host only when it serves none, and one event
  listener receives `exited` with the list of plugin ids the host served, so a shared host reports
  one crash for several plugins. Whether hosts are shared is invisible to the coordinator.
- Every JSON-RPC call carries `pluginId` in its parameters, so one host process may serve several
  plugins.

## Alternatives considered

- Policy in the host adapter: duplicated per hosting strategy, untestable without processes.

## Consequences

- The coordinator is unit-tested with a fake pool; real processes only for the isolation tests.
