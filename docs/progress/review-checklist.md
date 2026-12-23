# Milestone review checklist

Every milestone review (`<milestone>-review.md`) goes through all items and is repeated until clean.
A clean review closes the milestone: STATUS.md then lists it under "Done milestones" (no tag is made).

A review reads the diff since the commit that closed the previous milestone, and names both commits.
M0 to M6 are one commit each on `dev`; later milestones start after the commit that lists the
previous one as done in STATUS.md. Hashes and tags in the reviews of M0 to M6 are from the old
history (STATUS.md "History before the squash").

1. Acceptance criteria of the milestone (brief 16) are met and verified.
2. Hard constraints of brief sections 2, 4 and 15 hold.
3. dependency-cruiser passes without exceptions.
4. The change scenarios (architecture-review.md) are not worse than before: ProxyHeaderIdentityProvider
   and multiple users, SFTP VfsProvider, Electron with IpcCoreClient, SQLite to PostgreSQL, desktop-only
   plugin command, shared plugin host, Windows paths and permissions, live plugin installation, a Rust
   worker over stdio, an archive plugin, users with rights on roots, a paginated huge folder, an
   upgrade with interrupted jobs and an old PWA client, a name with invalid UTF-8 and a colon.
5. Tests test behaviour, not only that code runs.
6. Security items of brief section 12.
7. No `any`, `@ts-ignore`, or `eslint-disable` / `biome-ignore` without a reason.
8. UI tests use only roles, accessible names and documented data-testid through page objects.
9. Documentation is up to date (architecture.md and its topic files in `docs/architecture/`, ADRs, decisions-log, STATUS.md, testing.md).
10. No process link bypasses `MessageTransport`, and no file content travels in a JSON message.
11. Every new use case checks `AccessPolicy` and has a deny-all probe; every new mutating route works
    with `Idempotency-Key`.
12. Every new or changed stored format has a `schemaVersion` and a migration test; every new contract
    schema converts to JSON Schema; paths are structured on the wire and in storage.
13. Process tests (isolation suite, transport) pass 10 times in a row.
14. The Rust option stays open (ADR-0021): wire formats language-neutral, e2e tests black-box, stored
    formats portable, process boundaries as seams, paths structured.
15. What would a redesign, a new layout or a rule change have to touch? Scattering of one concept
    across files is a finding.
16. No component branches on layout or input type to render differently.
