# ADR-0032: A generic per-user data store for features

- **Status:** Accepted (owner decision 2026-12-21)
- **Date:** 2026-12-21

## Context

Bookmarks and tab sets each had their own repository port, JSON adapter, use cases, routes, events,
client calls and query keys (C-49, C-53). A feature built as a module (ADR-0031) could not be removed
without touching all of them, and every new feature that keeps data per user would add another set.

## Decision

The core offers one store of per-user data that features declare and use; it knows no feature.

- **Declaration.** A feature declares its data in `@fdash-app/contracts` with
  `defineUserData({ key, shape, schema, schemaVersion, limits })` in its module folder
  `packages/contracts/src/modules/<name>/`, and adds one line to `modules/registry.ts`
  (`USER_DATA_REGISTRY`). Server and client read the same registry (`USER_DATA_DEFINITIONS`).
  Keys are file names (`^[a-z][a-z0-9-]{0,63}$`); `settings` is reserved for the core.
- **Two shapes.** A `document` is one value with one revision and an `empty` value for a user who
  never stored one (revision 0). A `collection` holds items by id, each with its own revision taken
  from a counter of the user's file, so a deleted and re-created item never repeats a revision a
  stale client may hold (the tab set rule of C-53); `limits.maxItems` caps a collection. Every value
  is at most `limits.maxValueBytes` (default 256 KiB) as JSON.
- **Files.** `/config/users/<userId>/<key>.json`, an envelope `{ schemaVersion, revision, value }`
  (a collection keeps its counter in `revision` and its items, each `{ id, revision, updatedAt,
  value }`, in `value`), written atomically like every user file. Operations of one user and key
  run one after another. A file whose `schemaVersion` is older than the declaration's is not
  migrated until v1 (AGENTS.md): it is moved aside to `<key>.json.old` with a logged warning and the
  feature starts empty. A newer or invalid file stops startup, as before (brief 10.2). A file whose
  key is not declared (an orphan of a removed feature) is reported with a warning at startup and
  never deleted.
- **Application.** Port `UserDataStore` (values are opaque JSON), use cases `GetUserData`,
  `SaveUserDocument`, `SaveUserDataItem` and `DeleteUserDataItem`, each calling the `AccessPolicy`
  (resource `settings` of the caller, ADR-0016) and listed with a deny-all probe; an unknown key is
  `NOT_FOUND` (`details.key`), the wrong shape `VALIDATION_ERROR`. The declared keys reach the use
  cases as `UserDataKey`s mapped at the composition root.
- **Routes.** `GET /me/data/:key` (a document with its revision, or a collection's items),
  `PUT /me/data/:key` (a document, `If-Match` required), `PUT /me/data/:key/:id` (an item, created
  without `If-Match`) and `DELETE /me/data/:key/:id` (`If-Match` required); mutating routes are
  idempotent (ADR-0017). The HTTP transport checks a value with its key's schema and size limit.
  WebSocket `userData.changed { key, id?, revision? }` goes to the owner's clients only.
- **Client.** web-core `user-data/` checks answers with the declaration and reapplies a document
  change once after a `CONFLICT`; the app gives each module `ModuleHost.userData`, documents and
  collections kept current through the query cache (`["userData", key]`), refreshed by
  `userData.changed` events.
- **Settings stay core** with their own route and file.

API 2.4.0 adds the routes and the event. Moving bookmarks and tab sets onto the store removes their
own routes and events, a major version each time it happens (ADR-0015).

## Alternatives considered

- **Keep one repository per feature:** every feature adds a port, an adapter, routes and events in
  the core; a removed feature leaves them behind. Rejected by ADR-0031.
- **A free-form key-value store without declarations:** any client could store anything under any
  key, values would not be validated and a removed feature's keys would be indistinguishable from
  typos. Rejected: the registry keeps the server strict.
- **Per-feature migrations in the store:** not needed before v1 (owner rule); `schemaVersion` keeps
  the door open, a migration hook can be added to `defineUserData` at v1.

## Consequences

- A feature with per-user data needs no server code: a declaration and a module.
- The core cannot use domain types inside feature values: values are JSON checked by zod schemas at
  the boundary (bookmarks keep `VfsPathDto`s).
- Moving a feature onto the store discards its data stored the old way (moved aside, logged).
- Open item: the SQLite file still migrates (`schema_meta`); the move-aside rule for an older
  schema is not applied there yet (STATUS "Open questions").
