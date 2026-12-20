# ADR-0019: Revisions for user settings and tab sets

- **Status:** Accepted (owner decision D2, 2026-12-19)
- **Date:** 2026-12-19

## Context

Personal settings and saved tab sets are shared by all devices of a user. Two devices editing at the
same time would overwrite each other silently (last write wins), and a client could not tell whether
its copy is current.

## Decision

- User data is `Revisioned<T> { value, revision }` (`application/src/settings.ts`). The revision
  starts at 0 ("never stored", defaults) and grows by one on every change. Amendment (M4 review
  K-9, STATUS C-53): a tab set's revision comes from a counter per user file, so it grows on every
  change, may skip numbers and never repeats for an id after the set was deleted and created again.
- Every change names the revision it is based on. The repository ports take a `baseRevision` and fail
  with `CONFLICT` and `details.currentRevision` when the stored revision differs. The in-memory fakes
  implement the same rule and are tested.
- HTTP: the base revision travels in `If-Match: "<revision>"` (a strong entity tag), as the owner
  decided. Route contracts declare `revision: "required"` (`PATCH /me/settings`,
  `DELETE /me/tab-sets/:id`) or `"optional"` (`PUT /me/tab-sets/:id`: without `If-Match` it
  creates). A missing required `If-Match` is `VALIDATION_ERROR` with `details.reason:
  "ifMatchRequired"`; a stale one is `CONFLICT` (409). Responses carry the revision in the body
  (`{ revision, settings }`, `TabSet.revision`) and as `ETag`, so JSON clients need no header access.
  The route layer turns the header into `baseRevision` for the handler, so use cases and other
  transports (a desktop IPC client) pass the revision as a plain value.
- The WebSocket event `settings.changed { revision }` tells other clients to refetch.
- On `CONFLICT` the client reloads the current value, reapplies its change when it does not touch the
  same keys, and otherwise asks the user (M2 UI).
- Plugin settings stay last-write-wins for now (owner-edited, rarely concurrent); they can adopt the
  same rule later because the stored format is versioned (ADR-0018).

## Alternatives considered

- Last write wins: simple, silently loses changes made on another device.
- The revision as a body field or query parameter: transport-neutral, but not standard HTTP and not
  what the owner decided; implemented first by mistake and replaced the same day.
- Field-level merge on the server: more than settings need.

## Consequences

- The JSON files store the revision (inside the versioned format).
- Clients must keep the revision they read; the web client's settings hook does this (M2).
