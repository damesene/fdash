# ADR-0016: AccessPolicy port checked by every use case

- **Status:** Accepted (owner decision A3, 2026-12-19)
- **Date:** 2026-12-19

## Context

v1 has one user and no permissions, but users with rights on roots are a planned change. If use
cases do not ask "may this identity do this?" from the start, adding it later means reviewing every
use case and hoping none is missed.

## Decision

- Port `AccessPolicy.check(identity, action, resource)` returning `Result<void, DomainError>`
  (`PERMISSION_DENIED` on refusal; the message never names resources the user cannot see).
- Actions: `read`, `write`, `control` (jobs: cancel, answer, resume), `manage` (plugins, system,
  settings of others). Resources: `root`, `path`, `job` (with owner), `plugin`, `settings` (with
  owner), `system`. A path inside a mount names its configured root (`path.rootId`), so per-root
  rules cover archives.
- Every use case calls the policy before touching files, jobs, plugins or settings. Listing use cases
  filter (for example `ListRoots` returns only roots the identity may read) instead of failing.
- Use cases are created through one catalogue, `createUseCases` (`application/src/use-cases`), so the
  test `use-cases/access.test.ts` can run every use case against `FixedAccessPolicy` set to deny all
  and assert each one refuses or filters (a `PROBES` table; a new use case without a probe fails the
  test).
- v1 wiring: `AllowAllAccessPolicy` (`adapters-node/src/identity`), injected in `apps/server`.

## Alternatives considered

- Checks in the HTTP transport per route: the desktop transport and jobs would bypass them.
- Roles and ACLs now: no requirement yet; the coarse action and resource types can carry them later.
- Checks only in the domain: the domain has no identity or I/O and should not.

## Granularity and links (M1)

Use cases ask with the path the user named. Rights are meant per root in the first multi-user
version: a symlink can only lead to another place in the same root (`LocalVfsProvider` refuses
anything outside), so per-root rules hold whatever links exist. `ReadContent` also asks for a
final link's target. A policy with rules per path inside a root would also have to judge the real
location of links in intermediate components; that needs the provider to report the resolved path
and is part of the multi-user backlog, not of v1.

## Consequences

- A per-user rights model is an adapter (and a settings UI), not a change to use cases.
- Jobs are checked at submission and at control actions; a worker running a job does not re-check
  (rights changes during a running job take effect for the next action).
