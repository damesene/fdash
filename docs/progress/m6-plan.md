# M6 plan: hardening and release

Status: partly prepared in parallel with M5. The owner approved on 2026-12-21 an exception to the
workflow rule that a milestone starts only after the previous one is tagged: the items below that
do not collide with M5 work (the Docker image, the README with the deployment example, the startup
measurement) are prepared now (decisions-log 2026-12-21). The rest waits for `m5-done`.

## Acceptance criteria (brief section 16)

- [ ] `docker compose up` on a clean machine works end to end following only the README. Prepared:
      `deploy/verify.sh` builds the image and runs the README's example (Caddy, Authelia, fdash on
      an internal network) under a test domain and checks the login redirect, an authenticated
      listing and that fdash publishes no port; it passed on 2026-12-21. Still to do at the end of
      M6: a run on a clean machine following only the README, by a person.

## Work items

| #   | Item                                                                                                                                                                                                                                                                                                                                     | State                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 1   | Final Docker image: runtime stage with only the runtime apps' files and production dependency closure (`tooling/docker/stage-runtime.mjs`); 662 MB to 284 MB                                                                                                                                                                             | Done (in parallel with M5)   |
| 2   | PUID/PGID: entrypoint gives `/config` to `PUID:PGID` and drops root with `setpriv` (`tooling/docker/entrypoint.sh`); `--user` works without root                                                                                                                                                                                         | Done (in parallel with M5)   |
| 3   | Health check without curl, start period checked against measured startup; `NODE_ENV=production`; SIGTERM stops the server within a second; read-only root filesystem with tmpfs `/tmp`; `.dockerignore` keeps tests, docs and secrets out of the context                                                                                 | Done (in parallel with M5)   |
| 4   | Image checks in CI (`tooling/docker/check-image.sh`): size budget, healthy start hardened with PUID/PGID and with `--user`, owner of written files, PUID 0 refused, clean `docker stop`                                                                                                                                                  | Done (in parallel with M5)   |
| 5   | README: what fdash is, security model, quick start, configuration, PUID/PGID, volumes, restart policy, hardening, upgrades and backups                                                                                                                                                                                                   | Done (in parallel with M5)   |
| 6   | Deployment example `deploy/` (Caddy, Authelia forward authentication, fdash only on the internal network) and `deploy/verify.sh`                                                                                                                                                                                                         | Done (in parallel with M5)   |
| 7   | Startup measurement in CI (brief 14 item 9): median of 5 cold starts to health and to the first 10,000-entry listing, against budgets, in the job summary (`pnpm measure:startup`)                                                                                                                                                       | Done (in parallel with M5)   |
| 8   | Web time to first listing rendered (Playwright, through the e2e server setup), added to the startup measurement                                                                                                                                                                                                                          | Open (optional, see STATUS)  |
| 9   | App CSP (`default-src 'self'`, brief 12), sandbox CSP for user files and plugin pages reviewed together with the M5 plugin pages (L5)                                                                                                                                                                                                    | Waiting for M5               |
| 10  | Upload limits: `uploads.maxFileMegabytes` end to end (server, proxy notes, UI message), security tests of brief 15.2                                                                                                                                                                                                                     | Waiting for M5               |
| 11  | Accessibility pass (roles, names, focus, contrast in both themes, touch targets) over the finished UI including plugin pages                                                                                                                                                                                                             | Waiting for M5               |
| 12  | Performance pass (large folders, many jobs, plugin hosts, memory proportional to activity, brief 14 item 8)                                                                                                                                                                                                                              | Waiting for M5               |
| 13  | Carried over to M6 (STATUS "Carried over"): F-07 paged completed-step refs, G45 names a target root cannot store                                                                                                                                                                                                                         | Waiting for M5               |
| 14  | Release: version, tags, a published image (registry to be chosen by the owner)                                                                                                                                                                                                                                                           | Waiting for M5 and the owner |
| 15  | About at the bottom of the app menu (owner 2026-12-21): author Ondřej Slíva, link to github.com/damesene/fdash (also the AGPL source link of ADR-0030), core version and API version, in the desktop app also the desktop version. Electron artifacts named with both versions, e.g. `fdash-desktop-0.1.0-core-0.9.0-linux-x64.AppImage` | Open                         |

## Decisions taken for M6

- Base image stays `node:26-slim` (Debian, glibc); Alpine was rejected again (decisions-log
  2026-12-21).
- Runtime files by a filtered production install plus staging, not by bundling the apps: the image
  runs the same compiled files the tests run (decisions-log 2026-12-21).
