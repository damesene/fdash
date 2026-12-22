# ADR-0008: Contract-driven HTTP routes without fastify-type-provider-zod

- **Status:** Accepted (owner delegation, 2026-12-20)
- **Date:** 2026-12-19

## Context

Brief section 3 lists `fastify-type-provider-zod`. Version 7.0.0 declares `@fastify/swagger` as a
required peer dependency, and its model is per-route schemas declared in the server. fdash already has
one table of route contracts in `@fdash-app/contracts` (method, path, params, query, body, response,
`mutating`) that the browser client uses too.

## Decision (proposed, implemented conservatively)

`registerRoute(app, context, contract, handler)` in `apps/server/src/transport/http/register-route.ts`
registers a route from its contract: it validates params, query and body with the contract's zod
schemas, enforces the CSRF header and Origin check for `mutating` routes, resolves the identity,
validates the response before sending it, and maps errors through one table. The handler's types are
inferred from the contract. About 150 lines, no extra dependency.

## Alternatives considered

- `fastify-type-provider-zod` (brief): adds the swagger peer, duplicates the contract table in route
  options, and does not validate responses against the same schema by default.
- Hand-written validation per route: repetitive and easy to forget.

## Consequences

- Easy to reverse: replacing the body of `registerRoute` with the type provider touches one file.
- OpenAPI generation, if ever wanted, can be produced from the contract table directly.
- Amendment 2026-12-22 (OQ-3 A): validation, identity, idempotency, response validation and error
  bodies moved into the transport-neutral `@fdash-app/core-api` (`createCoreApi`, handlers keyed by route
  name). `registerRoute(app, context, routeName)` now registers a contract route by name and keeps
  only the HTTP part: the CSRF and Origin check, headers, status codes and `ETag`.
