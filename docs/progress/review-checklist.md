# Milestone review checklist

Every milestone review (`<milestone>-review.md`) goes through all items and is repeated until clean.

1. Acceptance criteria of the milestone (brief 16) are met and verified.
2. Hard constraints of brief sections 2, 4 and 15 hold.
3. dependency-cruiser passes without exceptions.
4. The change scenarios (architecture-review.md) are not worse than before: ProxyHeaderIdentityProvider
   and multiple users, SFTP VfsProvider, Electron with IpcCoreClient, SQLite to PostgreSQL, desktop-only
   plugin command, shared plugin host, Windows paths and permissions, live plugin installation.
5. Tests test behaviour, not only that code runs.
6. Security items of brief section 12.
7. No `any`, `@ts-ignore`, or `eslint-disable` / `biome-ignore` without a reason.
8. UI tests use only roles, accessible names and documented data-testid through page objects.
9. Documentation is up to date (architecture.md, ADRs, decisions-log, STATUS.md, testing.md).
