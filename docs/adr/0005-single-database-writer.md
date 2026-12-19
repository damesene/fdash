# ADR-0005: Single database writer

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Jobs, steps and logs are written while workers run; settings, tab sets and plugin state are written
from user actions. Concurrent writers to SQLite or to JSON files invite lock contention and corruption.

## Decision

Only the server process opens the SQLite database and writes the JSON state files (principle 5).
Workers and plugin hosts report through IPC; the server persists. SQLite runs with WAL,
`synchronous=NORMAL`, `busy_timeout=5000` and foreign keys on (`SqliteDatabase`). Step reports are
batched into transactions (the probe in ADR-0001 measured about 80 ms for 20,000 rows in 40
transactions). JSON files are written atomically (temporary file, fsync, rename) by adapters that own
their storage format and version it with `schemaVersion`.

All repository ports are asynchronous even though `node:sqlite` is synchronous, so a PostgreSQL or
remote store can replace SQLite without changing the application layer.

## Alternatives considered

- Workers writing their own steps to SQLite: faster in theory, but multiple writers, lock contention
  under load, and a crashed worker could leave a write half done.
- A database server: an extra service for a single-user tool; rejected by the brief.

## Consequences

- IPC volume grows with step count; batching (`stepsDone` carries many steps) keeps it bounded.
- `node:sqlite` calls block the event loop; batches are small enough (milliseconds) to keep the HTTP
  server responsive. Revisit if a probe in M3 shows otherwise.
