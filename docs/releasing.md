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

The server code in the image and in the desktop app is the `tsc` output bundled into one file per
process (docs/architecture.md "Runtime bundles"), not minified; the web bundle is minified by
Vite; nothing is obfuscated.

## Images

Published only when the owner publishes a release, never when the draft is created:

- Docker Hub `damson/fdash`
- GHCR `ghcr.io/fdash-app/fdash`

Each for `linux/amd64` and `linux/arm64`, with SBOM and provenance attestations. It is the image of the Rust
core (Dockerfile target `runtime-rust`).

`.github/workflows/image.yml` builds each platform on a GitHub runner of that kind (`ubuntu-24.04-arm` for arm64,
[free for public repositories](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)) and
runs `tooling/docker/check-image.sh` there. Nothing is compiled or checked under emulation. To publish, the
checked layers are pushed to GHCR by digest, without a tag; only when both platforms are there,
`tooling/docker/publish-tags.sh` joins them under the tags and copies them to Docker Hub.

A push to `dev`, or to a branch `ci/<name>`, that touches the image, its check or `rust/Cargo.lock` is a dry run:
both platforms are built and checked, and nothing is pushed.

The size budgets stand in `check-image.sh`, one per platform, for the unpacked size (the bytes of `docker export`). Docker's
own figure is the compressed size on some versions. When a new base image exceeds one, set it anew from the
size that the dry run prints for both platforms.

Tags:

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
3. Check that the LGPL source links still answer (GPLv3 section 6(d), which LGPL-3.0 applies to the
   wasm-vips binaries the renditions plugin ships, requires them while the release is offered):

   ```sh
   curl -sfIL https://github.com/kleisauke/wasm-vips/releases/tag/v0.0.20 >/dev/null && echo ok
   curl -sfIL https://github.com/kleisauke/wasm-vips/tree/43f66c1e5a2f1dba561bc1aec558cb79ebf0045e >/dev/null && echo ok
   ```

   When wasm-vips is upgraded, update the version, tag and commit in `THIRD-PARTY-NOTICES.md` and
   `plugins/renditions/THIRD-PARTY-NOTICES.md` (`tooling/release/src/staged-tree.test.ts` fails
   while the release link names another version than `plugins/renditions/package.json`).
4. Set `version` in the root `package.json` (for example `0.9.0`, or `0.9.1-rc.1` for a
   pre-release) and commit: `chore: release 0.9.0`.
5. Preview the notes if you like: `pnpm release:notes v0.9.0 --to HEAD`.
6. Tag and push the tag:

   ```sh
   git tag -a v0.9.0 -m "fdash 0.9.0"
   git push origin v0.9.0
   ```

7. The **Release** workflow builds the image for amd64 and arm64, runs `tooling/docker/check-image.sh` on both
   (size budget, licence texts, hardened start, jobs, a plugin, PUID/PGID, `--user`, clean stop; the image's
   staging already checked the build id and the licence texts with `release check-stage`) and then creates a **draft**
   release `fdash 0.9.0` (marked pre-release when the version has a `-`). If the image check
   fails, no draft appears: fix, delete the tag (`git push origin :v0.9.0`, `git tag -d v0.9.0`)
   and tag again.
8. Review the draft on GitHub (Releases). Its notes list the commits since the previous tag of the
   same line (a final release skips pre-releases, so `v0.9.0` lists everything since `v0.8.0`)
   grouped into Features, Fixes and Other changes, then the API version and the image names. Edit
   them: they are a draft written from commit subjects.
9. **Publish** the release. That starts the `publish-image` job: it checks the tag against
   `package.json` again, builds and checks amd64 and arm64 again, publishes them in both registries with the
   tags above and syncs the Docker Hub overview. When one platform fails, no tag appears: run the failed jobs again.

### The image of the Rust core

`docker build --target runtime-rust -t fdash:rust .` builds the server with the Rust core on the same
base and with the same rules (user, health check, read-only root). Node is in it only for plugin hosts.
`tooling/docker/check-image.sh fdash:rust` checks it. The release publishes this image.

The arm64 image on an amd64 machine, slow because everything runs under emulation:

```sh
docker run --privileged --rm tonistiigi/binfmt --install arm64   # until the next restart
docker build --platform linux/arm64 --target runtime-rust -t fdash:arm64 .
tooling/docker/check-image.sh fdash:arm64
```

`pnpm build:rust` builds the same executable for this machine, on Windows with the C runtime linked in,
into `rust/target/ship/release`. The licence texts of its crates come from `cargo-about` 0.9.3 with
`rust/about.toml`; the image build runs it.

## Verifying the published image

```sh
docker pull damson/fdash:0.9.0
tooling/docker/check-image.sh damson/fdash:0.9.0
docker run --rm --entrypoint node damson/fdash:0.9.0 -e "console.log(process.env.FDASH_VERSION)"   # 0.9.0
docker buildx imagetools inspect ghcr.io/fdash-app/fdash:0.9.0   # lists linux/amd64 and linux/arm64
```

`check-image.sh` takes an optional second argument, a file to append a Markdown summary to. It checks
the image of the platform that Docker pulled; with emulation set up, also one of another platform.

## Desktop line

The desktop app (`apps/desktop`, ADR-0006) has its own version, set in one place:
`version` in `apps/desktop/package.json`; it embeds the core of the root `package.json`.
`pnpm release:check-tag desktop-v<version>` checks a tag against it.

1. Set `version` in `apps/desktop/package.json`, commit, push, wait for CI.
2. Tag and push: `git tag desktop-v0.1.0 && git push origin desktop-v0.1.0`.
3. The workflow's `desktop-build` job checks the tag and builds on two runners, unsigned:
   Linux (AppImage and deb) and Windows (NSIS, **experimental**: `continue-on-error`,
   a failed Windows build is left out of the draft). Each build installs the workspace and runs
   `tooling/desktop/package-desktop.mjs`: it builds, stages the bundled runtime
   (`tooling/desktop/stage-desktop.mjs`, as the Docker image does) and runs electron-builder (`apps/desktop/electron-builder.config.cjs`,
   app id `io.github.fdash-app.fdash`).
4. `desktop-draft` creates a **draft pre-release** "fdash desktop <version> (preview)" with the
   files and generated notes that name the embedded core version
   (`node tooling/release/src/cli.ts notes desktop-v<version> --to HEAD` previews them).
5. The owner downloads the files, tries them, edits the notes and publishes. Nothing else happens
   on publishing (no image, no auto-update feed).

Files are named `fdash-desktop-<desktop>-core-<core>-<os>-<arch>.<ext>`, for example
`fdash-desktop-0.1.0-core-0.9.0-linux-x64.AppImage` (`<arch>` in Node's names: `x64`, `arm64`;
each runner builds its own architecture).

To build locally, after `pnpm install`:

```sh
pnpm --filter @fdash-app/desktop package:local --linux AppImage deb
```

It runs `tooling/desktop/package-desktop.mjs`, the same script as the workflow: `pnpm build` with
`VITE_FDASH_BUILD` set to the root version (otherwise the app suggests a reload on every start, and
the staging's `check-stage` refuses the tree), the staging, electron-builder, and the AppImage's
size budget (170 MB, with the Rust core and its Node 217 MB; reasons in the script). On Windows, `--win dir` makes
only the unpacked app (`win-unpacked/fdash.exe`), no installer. Output in
`apps/desktop/release/`; `FDASH_DESKTOP_EXECUTABLE=apps/desktop/release/linux-unpacked/fdash-desktop
xvfb-run -a pnpm test:e2e:desktop` tests the packaged app.

### Source map of the web app

The desktop packages leave out the source map of the web build (`apps/web/dist/assets/*.js.map`, 5.4 MB); the Docker
images keep it. To read a stack trace of a released app, build the map again from its tag: check out
`desktop-v<version>`, `pnpm install --frozen-lockfile`, then `VITE_FDASH_BUILD=<root version> pnpm build`. It belongs to the
release when the script beside it has the same name (`index-<hash>.js`) as in the app's `resources/core/apps/web/dist/assets`.

### With the Rust core

`package:local --rust-core <targets>` packages the app with the Rust core (ADR-0041) instead of the Node core,
for Linux and Windows. It needs the Rust toolchain; `cargo-about` is built into `.test-tmp/cargo-about` the first time. The
files are named `...-core-<core>-rust-<os>-<arch>`; the app id is the same, so one variant replaces the other when
installed. The Linux build needs glibc 2.34 or newer (Electron itself 2.25), when it is linked on Ubuntu 24.04. The job
`desktop-build-rust` of the workflow does it in the dry runs only: no tag builds it and no release holds it. Sizes:
docs/progress/rust-desktop.md section 9.

### Node of the desktop app

The package with the Rust core brings the official Node for JavaScript plugins (ADR-0041), staged by
`tooling/desktop/stage-node.mjs`. Its version is the one in `.node-version`. To change it:

1. Write the version into `.node-version`. CI and the desktop app follow it; `pnpm check` fails until step 2 is done.
2. Take `SHASUMS256.txt` and `SHASUMS256.txt.sig` from `https://nodejs.org/dist/v<version>/`, check the signature
   (`gpg --verify`, keys from https://github.com/nodejs/release-keys) and copy the lines of `linux-x64.tar.gz` and
   `win-x64.zip` into `tooling/desktop/node-files.sha256`.
3. Run `pnpm test:conformance --core rust --node <the new executable> intruder` on both systems.

The Linux package also brings Debian's `libatomic.so.1`, pinned in `stage-node.mjs`; staging it needs `dpkg-deb`.

### Runners and signing

desktop-v0.1.0 is built on Electron 46.0.0-beta.7 and published as a **pre-release** (owner
decision 2026-12-23); say so in its notes and move to a stable 46.x when it exists.

**Unsigned files.** Windows SmartScreen warns about the unsigned installer (More info, Run anyway).

**macOS.** The first release has no macOS package (owner, 2026-12-24), so the workflow does not build one; the `mac`
settings of `electron-builder.config.cjs` stay. A dmg is possible only with the Node core until the Rust core runs on macOS. To
bring it back:

- in `release.yml`, a matrix entry of `desktop-build` (`os: macos`, `runner: macos-latest`, `targets: --mac dmg`,
  `experimental: false`), `fdash-desktop-*.dmg` among its uploaded files and `*.dmg` in the check of `desktop-draft`;
- in the README, the download and how to open an app that is not notarised (below).

In two dry runs (the first was 51370655728) no macOS runner picked the job up and it ended as cancelled without a step, which
marks the whole run as failed. `timeout-minutes` counts only from the job's start, not its time in the queue. `macos-latest`
builds for `arm64`. The dmg is signed ad hoc (`identity: "-"` in the electron-builder
config, no hardened runtime, no notarisation): without any signature, Apple Silicon reports a
downloaded app as "damaged" with no way past it; with the ad-hoc signature Gatekeeper only warns.
Users open it the first time with a right click on the app, Open (on macOS 15 and later: open it
once, then System Settings, Privacy & Security, Open Anyway), or remove the quarantine flag:
`xattr -dr com.apple.quarantine /Applications/fdash.app`. This could not be verified on the Linux
build machine; check it on a Mac before publishing the draft.

Not covered yet: signing with a developer identity and notarisation, the other Electron fuses (M6-28),
auto-update, and builds for a second architecture per OS.

## Before the first release (owner)

1. **Repository in the organisation `fdash-app`**: transferred on 2026-12-24 (decisions-log), and
   every address in the repository names `fdash-app/fdash`; the Docker Hub image `damson/fdash`
   stays. GitHub redirects the old URLs. `tooling/architecture/src/repository-address.test.ts`
   fails when a living file names the old address (history is its only exception).
   Still to do:
   - Check that the secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` exist in the moved
     repository (the CLA workflow needs none but `GITHUB_TOKEN`).
   - The GHCR package is created under the organisation by the first publish; make it public there
     ("One-time setup").
   - In every other clone, point `origin` at the new address. The history of `dev` was squashed on
     2026-12-23, so check out `origin/dev` afresh instead of pulling (commit or copy away local
     work first; the last command resets the local `dev`):

     ```sh
     git remote set-url origin https://github.com/fdash-app/fdash.git
     git fetch origin
     git checkout -B dev origin/dev
     ```

   The desktop app id is `io.github.fdash-app.fdash` (owner, 2026-12-24;
   `apps/desktop/electron-builder.config.cjs`). Keep it from the first release on: another id is a
   new app for the operating system (the bundle id on macOS; on Windows the AppUserModelID and the
   installer's registration, so pins and notification settings start afresh and an update no longer
   replaces the installed app). The data folder does not depend on it (`<appData>/fdash`,
   docs/architecture/desktop.md "Data").
   A test build installed on Windows with the earlier id `io.github.damesene.fdash` is not replaced
   by a build with the new one, although both install into the same folder by default: uninstall it
   first (Settings, Apps). The uninstaller keeps the data folder, so settings and jobs stay.
2. **Publish the npm packages** `@fdash-app/contracts` and then `@fdash-app/plugin-sdk`, same
   version, from a clean checkout (`pnpm publish` in each package, ADR-0035). The release
   workflow does not publish to npm.
