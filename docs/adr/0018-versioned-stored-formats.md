# ADR-0018: Every stored format carries a version and has migrations

- **Status:** Accepted (owner decision D1, 2026-12-19)
- **Date:** 2026-12-19

## Context

fdash stores JSON state files, JSON columns in SQLite (plans, drafts, tasks, progress, errors) and
reads `fdash.yaml`. An upgrade must read what an older build wrote, and an interrupted job from an
older build must either resume correctly or say clearly why it cannot.

## Decision

- **One mechanism for stored JSON.** `defineVersionedFormat` (`adapters-node/src/storage/
  versioned-format.ts`) defines a format by name, current version, a zod schema for the current
  version and one migration per older version (`migrations[n]` turns version `n` into `n + 1`).
  `encode` writes `schemaVersion`; `decode` migrates step by step and validates. A missing
  `schemaVersion` is version 0 (data written before versioning). A newer or unknown version, a failed
  migration or a failed validation is a `StoredFormatError` naming the format. zod is a dependency of
  `adapters-node` for this (storage formats belong to the adapter, not to `contracts`).
- **JSON state files** (settings, tab sets, plugin state, plugin settings) use it; an error stops
  startup with a message naming the file (brief 10.2).
- **SQLite JSON columns** (`plan_json`, `draft_json`, `task_json`, `progress_json`, `error_json`) use
  it per column; the table schema itself is migrated by numbered SQL files and `schema_meta`.
- **Interrupted jobs that cannot be read.** A job whose stored plan or task fails to decode is not an
  error at startup: it is marked `notResumable { reason }` (domain `Job`), stays `interrupted`, and
  the state machine refuses `interrupted → queued` for it (`INVALID_TRANSITION` with the reason). The
  user can only discard it. The same applies when a job needs a plugin version that is gone (OQ-5).
- **`fdash.yaml`** has `version: 1` (`CONFIG_VERSION`, literal in the schema). A file without
  `version` is read as version 1 (same shape); a newer version stops startup with a clear message.
  Migrations of the config run in `load-config.ts` before validation.

## Alternatives considered

- Versioning only the database schema: JSON columns would change shape silently.
- Migrating all stored jobs at startup: slow for large histories and fails startup for one bad row;
  decoding on read with a per-job verdict isolates failures.
- Failing startup for an unreadable interrupted job: one stale job would block the whole instance.

## Consequences

- Every change to a stored shape needs a migration and a test that decodes the previous version.
- A downgrade is not supported: an older build refuses newer files with a clear message.
- On-disk format documentation (backlog) lists each format with its versions.

## Amendment 2026-12-26: the configuration is TOML

Owner decision. The instance configuration is `fdash.toml`; `fdash.yaml` is not read any more and not converted. The keys,
defaults and checks are the same, and so are the rules for `version`, which stays 1. When `fdash.toml` is missing and a
`fdash.yaml` lies beside it, a warning in the log says that its values belong into `fdash.toml`; a start that fails then
says so too. The old file is never changed.

- Reason: TOML is made for configuration edited by hand, without YAML's indentation and implicit types, and its Rust crate
  is the one cargo's own files are read with, while `serde_yaml` is deprecated.
- TOML has no null, so a key without a value (`server.publicUrl`) is left out.
- Dates and decimal numbers, which no key takes, are refused with their key and place.
- A backslash in double quotes starts an escape in TOML, so an error there says to write a Windows path in single quotes. On
  Windows a root path with a control character is refused with the same words, because `"\\nas\films"` is valid TOML.
