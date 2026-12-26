# ADR-0017: Idempotent mutating requests

- **Status:** Accepted (owner decision B3, 2026-12-19)
- **Date:** 2026-12-19

## Context

A lost response, a double click or a reconnect makes a client repeat a mutating request. Repeating
"submit plan" or "paste" must not start a job twice.

## Decision

- **Plan submission is idempotent by plan id.** Submitting a plan id that was already submitted by
  the same user returns the existing job instead of creating another (implemented with `SubmitPlan`
  in M3; the plan record keeps the job id until it expires). Since 2026-12-26 only a submission with the same choices (operations left out,
  files to separate) is the same one. With other choices it is refused with `CONFLICT` and `details.reason` "startedOtherwise": the
  existing job does something else than the user just confirmed. The job keeps its choices with its plan.
- **Client keys for every mutating route.** A mutating request may carry the header
  `Idempotency-Key` (`IDEMPOTENCY_KEY_HEADER`, pattern `^[A-Za-z0-9_-]{8,128}$`), unique per user
  action. `IdempotencyCache` (`application/src/idempotency`) remembers the outcome per scope
  (`userId METHOD path`) and key, with a fingerprint of the request (`JSON.stringify` of params, query
  and body):
  - same key, same fingerprint: the stored outcome (also while the first request still runs);
  - same key, different fingerprint: `CONFLICT` (client bug);
  - an exception (a bug) is not remembered.
- The cache is in memory with a lifetime of 10 minutes and at most 10,000 keys (oldest forgotten
  first), created by `createCoreApi` (`@fdash-app/core-api`, OQ-3 A) with an injectable clock. The core
  API applies it to every route marked `mutating` (`runIdempotent`); over HTTP the key comes from
  the `Idempotency-Key` header, over another transport from its request.
- A restart forgets the keys; that is safe because plan submission is idempotent by itself and other
  mutations are either naturally idempotent (settings with revisions, ADR-0019) or cheap to repeat.

## Alternatives considered

- Keys stored in SQLite: survives restarts, but adds writes to every mutation for a rare case.
- Idempotency only for job submission: drafts, settings and plugin staging would still double-act.
- Server-generated request ids: the client cannot know the id of a request whose response it lost.

## Consequences

- The web client generates a key per user action (from M2/M3) and reuses it on retry.
- Streamed uploads (M3) have no body to fingerprint; the upload route will not use the cache and a
  repeated upload relies on its conflict policy (decided when the route is built; recorded in
  decisions-log then).

## Amendment 2026-12-20 (M3 review P-7)

The upload route remembers only successful outcomes: a failed upload changed nothing, and its cause may be the attempt's own body, so a retry with the same key runs again.
