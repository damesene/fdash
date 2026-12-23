# Releasing fdash

How the owner releases fdash. The rules come from the owner's decisions of 2026-12-21
(`docs/decisions-log.md`, brief section 13 "Releases and versions"); the automation is
`.github/workflows/release.yml` and `tooling/release/`.

## Release lines

| Line    | What it ships                                            | Tags                 | Version set in                           |
| ------- | -------------------------------------------------------- | -------------------- | ---------------------------------------- |
| Server  | The core with the web UI: one Docker image, no web image | `v<version>`         | `version` in the root `package.json`     |
| Desktop | The Electron app, naming the core version it embeds      | `desktop-v<version>` | `version` in `apps/desktop/package.json` |

The first releases are `v0.9.0` and `desktop-v0.1.0`. Until 1.0, stored formats may still change
without migrations (AGENTS.md). Compatibility between the core and any client is the API version
(`API_VERSION` in `packages/contracts/src/versioning.ts`, ADR-0015), not the release version.

The release version is set in one place, the root `package.json`. The workflow refuses a tag that
does not name it (`pnpm release:check-tag v<version>` runs the same check locally) and builds the
image with `FDASH_VERSION=<version>`, which the server reports in `/api/v1/health` and in its
headers and the web bundle carries as its build id; About shows it as the core version. Builds
outside a release keep their own ids (CI the commit SHA, the preview `git describe`, a plain
`docker build` `dev`).

The server code in the image is the `tsc` output, not minified; the web bundle is minified by
Vite; nothing is obfuscated.

## Images

Published only when the owner publishes a release, never when the draft is created:

- Docker Hub `damson/fdash`
- GHCR `ghcr.io/damesene/fdash`

Each for `linux/amd64` and `linux/arm64` (arm64 built under QEMU emulation, so the publish job
takes much longer than CI's image build), with SBOM and provenance attestations. Tags:

| Release                     | Image tags               |
| --------------------------- | ------------------------ |
| `v0.9.0` (final)            | `0.9.0`, `0.9`, `latest` |
| `v0.9.1-rc.1` (pre-release) | `0.9.1-rc.1` only        |

The Docker Hub overview is replaced by `README.md` (relative links pointing at GitHub) on every
publish.

## One-time setup (owner)

1. Repository secrets (Settings, Secrets and variables, Actions): `DOCKERHUB_USERNAME` and
   `DOCKERHUB_TOKEN`, a Docker Hub personal access token with **Read, Write, Delete** scope (the
   overview update needs more than Read and Write).
2. The Docker Hub repository `damson/fdash` exists (public).
3. GHCR needs no secret (the workflow's `GITHUB_TOKEN` with `packages: write`). After the first
   publish, the package `fdash` is private: make it public in the package settings and check that
   it is linked to the repository.

## Releasing a server version

1. Make sure `dev` is merged into the commit you release and that its CI run is green (a tag push
   does not run `ci.yml`).
2. Update the README where it describes the state of the project (it becomes the Docker Hub
   overview).
3. Set `version` in the root `package.json` (for example `0.9.0`, or `0.9.1-rc.1` for a
   pre-release) and commit: `chore: release 0.9.0`.
4. Preview the notes if you like: `pnpm release:notes v0.9.0 --to HEAD`.
5. Tag and push the tag:

   ```sh
   git tag -a v0.9.0 -m "fdash 0.9.0"
   git push origin v0.9.0
   ```

6. The **Release** workflow builds the image for amd64, runs `tooling/docker/check-image.sh` on it
   (size budget, hardened start, PUID/PGID, `--user`, clean stop) and then creates a **draft**
   release `fdash 0.9.0` (marked pre-release when the version has a `-`). If the image check
   fails, no draft appears: fix, delete the tag (`git push origin :v0.9.0`, `git tag -d v0.9.0`)
   and tag again.
7. Review the draft on GitHub (Releases). Its notes list the commits since the previous tag of the
   same line (a final release skips pre-releases, so `v0.9.0` lists everything since `v0.8.0`)
   grouped into Features, Fixes and Other changes, then the API version and the image names. Edit
   them: they are a draft written from commit subjects.
8. **Publish** the release. That starts the `publish-image` job: it checks the tag against
   `package.json` again, builds amd64 and arm64, pushes both registries with the tags above and
   syncs the Docker Hub overview.

## Verifying the published image

```sh
docker pull damson/fdash:0.9.0
tooling/docker/check-image.sh damson/fdash:0.9.0
docker run --rm --entrypoint node damson/fdash:0.9.0 -e "console.log(process.env.FDASH_VERSION)"   # 0.9.0
docker buildx imagetools inspect ghcr.io/damesene/fdash:0.9.0   # lists linux/amd64 and linux/arm64
```

`check-image.sh` takes an optional second argument, a file to append a Markdown summary to. On an
arm64 host, the same `check-image.sh` run verifies the arm64 image.

## Desktop line

The desktop app (`apps/desktop`, ADR-0006) has its own version, set in one place:
`version` in `apps/desktop/package.json`; it embeds the core of the root `package.json`.
`pnpm release:check-tag desktop-v<version>` checks a tag against it.

1. Set `version` in `apps/desktop/package.json`, commit, push, wait for CI.
2. Tag and push: `git tag desktop-v0.1.0 && git push origin desktop-v0.1.0`.
3. The workflow's `desktop-build` job checks the tag and builds on three runners, unsigned:
   Linux (AppImage and deb), macOS (dmg) and Windows (NSIS, **experimental**: `continue-on-error`,
   a failed Windows build is left out of the draft). Each build installs and builds the workspace,
   stages the runtime with a fresh production install (`tooling/desktop/stage-desktop.mjs`, as the
   Docker image does) and runs electron-builder (`apps/desktop/electron-builder.config.cjs`,
   app id `io.github.damesene.fdash`).
4. `desktop-draft` creates a **draft pre-release** "fdash desktop <version> (preview)" with the
   files and generated notes that name the embedded core version
   (`node tooling/release/src/cli.ts notes desktop-v<version> --to HEAD` previews them).
5. The owner downloads the files, tries them, edits the notes and publishes. Nothing else happens
   on publishing (no image, no auto-update feed).

Files are named `fdash-desktop-<desktop>-core-<core>-<os>-<arch>.<ext>`, for example
`fdash-desktop-0.1.0-core-0.9.0-linux-x64.AppImage` (`<arch>` in Node's names: `x64`, `arm64`;
each runner builds its own architecture, so macOS on `macos-latest` gives `arm64`).

To build locally (Linux): `pnpm build`, then the staging commands of the workflow's "Stage the
app" step (they replace `node_modules` with a production install and restore it), then
`pnpm --filter @fdash-app/desktop package --linux AppImage deb`. Output in
`apps/desktop/release/`; `FDASH_DESKTOP_EXECUTABLE=apps/desktop/release/linux-unpacked/fdash-desktop
xvfb-run -a pnpm test:e2e:desktop` tests the packaged app.

Not covered yet: signing and notarisation (macOS Gatekeeper and Windows SmartScreen warn about the
unsigned files), auto-update, and builds for a second architecture per OS.

## Before the first release (owner)

1. **Move the repository to the organisation `fdash-app`** (decisions-log 2026-12-22). GitHub
   redirects the old URLs, but these name the repository or its images and change with the move:
   - `.github/workflows/release.yml`: `GHCR_IMAGE` becomes `ghcr.io/fdash-app/fdash` (the GHCR
     package is created under the organisation; make it public there);
   - `.github/workflows/cla.yml`: `path-to-document` (the CLA link);
   - `apps/web/src/features/about/use-about.ts` `SOURCE_URL` (About and the AGPL source offer),
     with `apps/web/src/ui/about-dialog.test.tsx` and `e2e/pages/about-dialog.ts`;
   - `packages/contracts/package.json` and `packages/plugin-sdk/package.json` `repository.url`,
     and the links in their `README.md`;
   - this file and the README's image names; the Docker Hub image `damson/fdash` stays.
   - Check that the secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (and the CLA workflow's)
     exist in the moved repository.

   The app id `io.github.damesene.fdash` of the desktop app is an owner decision of its own;
   whether it follows the move is still open.
2. **Publish the npm packages** `@fdash-app/contracts` and then `@fdash-app/plugin-sdk`, same
   version, from a clean checkout (`pnpm publish` in each package, ADR-0035). The release
   workflow does not publish to npm.
