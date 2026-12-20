# ADR-0012: Plugin package changes take effect after a controlled restart

- **Status:** Accepted (owner decision)
- **Date:** 2026-12-19

## Context

The first brief installed, upgraded and removed plugins while the server runs. The owner decided that
these changes take effect only after a controlled restart; enabling and disabling stay immediate
(brief 8.4, ADR-0003).

## Decision

- **Staging**: `PluginPackageManager.stageInstall` unpacks and validates a package and returns the
  requested permissions; after the owner confirms, `commit` moves it to the pending area
  (`/config/plugins/.pending/`). `stageRemove` marks a plugin for removal; `cancelPending` discards a
  pending change. The adapter's `changeEffect` (known before any change) says whether changes take
  effect `afterRestart` (v1) or `now` (a future live adapter); the port documents the use-case order
  for both, including releasing the plugin's host before a live swap.
- **Apply at startup**: `applyPending` runs before plugins load, in the order remove, upgrade,
  install. A failing change is shown on the plugin (`pendingError`) and never stops the server.
- **Restart state model** (`packages/application/src/restart.ts`, pure, property-tested):
  `idle`, `scheduled` (mode `afterJobs`, cancellable, holds queued jobs), `restarting` (final).
  `now` cancels running jobs in a controlled way (they become `interrupted` and resumable);
  `afterJobs` restarts when the running job count reaches zero.
- **`ApplicationLifecycle` port**: `startId` (clients reload when it changes after reconnecting) and
  `restart()`. The Node adapter `ProcessExitLifecycle` runs the shutdown hook and exits with code 75;
  Docker's `restart: unless-stopped` starts the container again (README, `docker-compose.example.yml`).
  A desktop shell implements the port its own way.
- **Contracts**: `GET/POST/DELETE /api/v1/system/restart`, `RestartState`, WebSocket
  `system.restart { state }`, `holdReason: "restart"` on held queued jobs, and plugin DTOs with a
  `pending` change (M5 draft).

## Alternatives considered

- Live installation (first brief): swaps code and contributions in a running server and in open
  clients; more failure modes, rejected for v1 by the owner. Still possible later behind
  `PluginPackageManager` without changes outside adapters.
- Restart by re-executing the process from inside Node: platform-specific, and loses the container's
  supervision; the restart policy is the standard mechanism.

## Consequences

- The job coordinator (M3) must consult `holdsNewJobs` before starting a queued job and report
  running job counts to the restart state.
- Running without a restart policy leaves fdash stopped after a plugin change; the README says so.
