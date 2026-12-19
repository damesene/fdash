# ADR-0019: Revisions for user settings and tab sets

- **Status:** Accepted (owner decision D2, 2026-12-19)
- **Date:** 2026-12-19

## Context

Personal settings and saved tab sets are shared by all devices of a user. Two devices editing at the
same time would overwrite each other silently (last write wins), and a client could not tell whether
its copy is current.

## Decision

- User data is `Revisioned<T> { value, revision }` (`application/src/settings.ts`). The revision
  starts at 0 ("never stored", defaults) and grows by one on every change.
- Every change names the revision it is based on. The repository ports take a `baseRevision` and fail
  with `CONFLICT` and `details.currentRevision` when the stored revision differs. The in-memory fakes
  implement the same rule and are tested.
- Contracts: `RevisionSchema`; `GET /me/settings` returns `{ value, revision }`
  (`UserSettingsResponseSchema`); `PATCH /me/settings` takes `{ revision, patch }`;
  `PUT /me/tab-sets/:id` takes an optional `revision` (absent means a new tab set);
  `DELETE /me/tab-sets/:id?revision=`.
- The WebSocket event `settings.changed { revision }` tells other clients to refetch.
- On `CONFLICT` the client reloads the current value, reapplies its change when it does not touch the
  same keys, and otherwise asks the user (M2 UI).
- Plugin settings stay last-write-wins for now (owner-edited, rarely concurrent); they can adopt the
  same rule later because the stored format is versioned (ADR-0018).

## Alternatives considered

- Last write wins: simple, silently loses changes made on another device.
- ETag and `If-Match` headers: equivalent, but would split the revision between headers and body and
  differ between HTTP and a desktop transport. A body field is transport-neutral.
- Field-level merge on the server: more than settings need.

## Consequences

- The JSON files store the revision (inside the versioned format).
- Clients must keep the revision they read; the web client's settings hook does this (M2).
