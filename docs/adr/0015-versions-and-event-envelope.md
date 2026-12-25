# ADR-0015: API and build versions, WebSocket envelope with resume

- **Status:** Accepted (owner decisions C3 and C4, 2026-12-19)
- **Date:** 2026-12-19

## Context

After an upgrade, an open browser tab (or an installed PWA) keeps running old code against a new
server. It must notice, and must never be stuck on a cached old version. WebSocket events were a
flat union without sequence numbers, so a client that reconnected could not tell whether it missed
events, and a payload could not evolve without breaking old clients.

## Decision

- **Versions** (`contracts/src/versioning.ts`): `API_VERSION` is the semver of the HTTP and WebSocket
  contracts (`1.0.0` at first; `1.1.0` adds job retry, `1.2.0` jobs that wait for Start (ADR-0027), `1.3.0` the path parse route (`GET /fs/parse`), `1.4.0` "Clear finished" (`POST /jobs/clear-finished`), `2.0.0` structured job labels (`JobDto.label` is a `JobLabelSchema` object instead of a text, an incompatible change, so the major version), `2.1.0` a paste of a copy draft consumes the draft and answers its own job (no shape change, owner decision 2026-12-21), `2.2.0` upload jobs (`POST /jobs/upload`, `PUT /jobs/:id/files/:index`, job and label kind `upload`, error code `UPLOAD_INTERRUPTED`; ADR-0029), `2.3.0` the optional listing filter (`GET /fs/list?filter=`, type to filter, owner decision 2026-12-21), `2.4.0` the generic per-user data store (`GET/PUT /me/data/:key`, `PUT/DELETE /me/data/:key/:id`, event `userData.changed`; ADR-0032), all 2026-12-21; `3.0.0` bookmarks moved to the per-user data store as the `bookmarks` key: `GET/PUT /me/bookmarks` and the event `bookmarks.changed` are removed, an incompatible change, 2026-12-22; `4.0.0` tab sets moved to the store as the `tab-sets` key: `GET /me/tab-sets`, `PUT` and `DELETE /me/tab-sets/:id` and the event `tabSets.changed` are removed, 2026-12-22; `5.0.0` a plan's `writeFile` operation carries `size` and `sha256` instead of
  `contentBase64`, so no plan, job or event carries file content (P-13), an incompatible change,
  2026-12-22). Every HTTP response carries `x-fdash-api-version` and `x-fdash-build`
  (build from `FDASH_VERSION`, `dev` otherwise; set by an `onSend` hook in `apps/server`). The
  WebSocket `welcome` message carries both too.
- **Client reaction** (`web-core/src/sync/version-check.ts`, pure): a different API major version is
  `reloadRequired` (reload at once); the same API but a different build is `reloadSuggested` (the UI
  offers a reload); otherwise `current`. `CoreClient.onServerVersions` reports the versions seen;
  `apps/web/src/infrastructure/version-watcher.ts` reloads at most once per server build and session
  (sessionStorage key), so a stale cache cannot cause a reload loop.
- **Service worker** (M4): serves the app shell network first and never blocks a new version.
- **WebSocket envelope** (`contracts/src/ws.ts`): every server message is
  `{ seq, type, version, payload }`. `seq` grows by one per event on this server instance; `version`
  is the payload schema version (1 for all types, except `job.updated`: 2 since API 1.2, a job's
  `draft` became a union, ADR-0027; 3 since API 2.0, a job's `label` became structured data; 4 since
  API 2.2, a job may be an upload, ADR-0029; 5 since API 4.3, download jobs, ADR-0033; 6 since API
  5.0, `writeFile` operations without content, P-13;
  `WS_PAYLOAD_VERSIONS` in `ws.ts`). The client's first message is
  `hello { apiVersion, lastSeq? }`; the server answers `welcome { apiVersion, build, resumed }` and
  then either replays the events after `lastSeq` from a short buffer or sends `resync`, after which
  the client reloads its state over HTTP. v1 may always answer `resync`.
- `web-core/src/sync/event-sequence.ts` tracks `seq` on the client and detects gaps (a gap means
  resync).
- Event payloads: `job.updated`, `job.progress`, `job.question`, `fs.changed`, `plugins.changed`,
  `settings.changed { revision }`, `system.restart { state }`, `mounts.closed { roots, reason }`.

## Alternatives considered

- Version only in `/health`: the client would have to poll; headers cost nothing per response.
- Reload on every build change: interrupts work for compatible updates; asking is enough.
- No sequence numbers, always reload after reconnect: correct but wasteful; `seq` keeps that as the
  fallback (`resync`) and allows a cheap resume later.
- A flat union on `type` (decision C-4, replaced): no place for a payload version or sequence.

## Consequences

- Adding a field to a payload is compatible; changing one bumps that payload's `version` and the
  server may send both versions during a transition.
- A server restart resets `seq` and empties the replay buffer, so a reconnecting client always gets
  `resync`; the restart overlay uses `startId` from the restart state (brief 11.11), not `seq`.
- The replay buffer is optional; until it exists the server always sends `resync`.

## Amendment (2026-12-20, M3)

- `welcome` carries `startId` (changes with every server start) and `hello` may send the `startId`
  its `lastSeq` belongs to (G36). The server replays only within one start; the client reloads its
  state (not the page) when the start differs. Page reloads stay with the version rules above.
- `seq` is counted per connection, not per server: events are routed per user (G23), so a shared
  counter would show every client gaps caused by other users' events. `welcome` and `resync` carry
  the current `seq` without advancing it.
- Clients read a server message in two steps (`readWsServerFrame`, G34): the envelope first, so an
  unknown event type is skipped with its `seq`; a known type in a newer payload `version` makes the
  client reload its state. Server payloads are `z.object`, so added fields are tolerated.

## Amendment 2026-12-24

`fs.changed` and the client messages `watch` and `unwatch` are removed (OQ-17): no core ever watched folders. A client
that still sends one is disconnected like after any invalid message, so the API version is 6.0.0.

## Amendment 2026-12-25

From now on a new value in an answer, such as an error code or a job kind, raises the major version, because a client that
knows the list refuses it. Version 2.2.0 raised only the minor for `UPLOAD_INTERRUPTED`. The fingerprint of the API decides
(ADR-0048).
