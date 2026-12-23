# fdash

fdash ("file dash") is a self-hosted web file manager that runs in a Docker container and is used
from a browser on desktop and on mobile: two keyboard-driven panels with tabs on wide screens, one
swipeable panel on phones, background jobs (copy, move, delete, upload) in isolated processes, and
plugins installed without rebuilding the application.

**Status:** pre-release. Milestones M0 to M4 are done, M5 (plugins) is in progress and M6
(hardening and release) is being prepared. See [`docs/progress/STATUS.md`](docs/progress/STATUS.md)
and the approved plan in [`docs/brief.md`](docs/brief.md). Released images are published to
Docker Hub (`damson/fdash`) and GHCR (`ghcr.io/damesene/fdash`) for amd64 and arm64; until the
first release (v0.9.0), build the image from this repository (below).

A **desktop app** (Electron, release line `desktop-v*`, first `desktop-v0.1.0`) runs the same core
on your own computer without Docker, a port or a proxy: unsigned preview builds for Linux
(AppImage, deb), macOS (dmg) and Windows (experimental). It keeps its data in the OS's application
data folder and starts with your home folder as its root; add roots in `core/fdash.yaml` there
(the configuration file described below). See [`docs/releasing.md`](docs/releasing.md)
"Desktop line". Its log is `logs/fdash.log` in the same folder (on Windows
`%APPDATA%\fdash\logs\fdash.log`); when the app cannot start, its error dialog shows the latest
errors and opens that folder. **Windows status:** the core has not yet been seen running on
Windows; a Windows CI job is being brought to green, and the known differences and fixes are
listed in [`docs/progress/windows-support.md`](docs/progress/windows-support.md).

## Security model: read this first

fdash has **no authentication of its own**: no login, no passwords, no sessions. Anyone who can
reach its port can read, change and delete every file in its roots. It is built to run behind a
reverse proxy that authenticates users, for example Caddy or Traefik with
[Authelia](https://www.authelia.com/) forward authentication.

- **Never publish fdash's port** (no `ports:` on the fdash service, no `-p`). Attach it only to an
  internal Docker network that the reverse proxy shares.
- Every request that reaches fdash must have passed the proxy's authentication. fdash logs a warning
  at startup when it listens on a non-loopback address, as a reminder.
- Set `FDASH_PUBLIC_URL` to the address users open (`https://files.example.com`): mutating requests
  must carry a custom header and an `Origin` that matches it (CSRF protection).
- fdash only serves the folders configured as roots; read-only roots cannot be changed through it.
- The container drops root before fdash starts and runs as `PUID`/`PGID` (or as the `--user` you
  give it). Plugins run in separate processes with Node's permission model.

## Quick start

A complete example with Caddy and Authelia is in [`deploy/`](deploy/):

| File                                                                       | Content                                                                 |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [`deploy/compose.yml`](deploy/compose.yml)                                 | Caddy (the only service with ports), Authelia and fdash on `backend`    |
| [`deploy/Caddyfile`](deploy/Caddyfile)                                     | The Authelia portal and fdash with `forward_auth`                       |
| [`deploy/authelia/configuration.yml`](deploy/authelia/configuration.yml)   | Minimal Authelia configuration: file users, access rules, local storage |
| [`deploy/authelia/users_database.yml`](deploy/authelia/users_database.yml) | One example user with a placeholder hash to replace                     |
| [`deploy/generate-secrets.sh`](deploy/generate-secrets.sh)                 | Creates Authelia's three secrets in `deploy/authelia/secrets/`          |
| [`deploy/verify.sh`](deploy/verify.sh)                                     | Builds and checks the whole stack on a test domain                      |

You need Docker with Compose, a domain with two names pointing at the host (here
`files.example.com` and `auth.example.com`) and ports 80 and 443 reachable for Caddy's automatic
certificates.

1. Build the image from this repository:

   ```sh
   docker build -t fdash:latest .
   ```

2. Copy `deploy/` to where the stack should live and edit it:
   - replace `example.com` with your domain in `compose.yml`, `Caddyfile` and
     `authelia/configuration.yml`;
   - in `compose.yml`, set `FDASH_ROOTS` and the matching `volumes` to your folders, and `PUID` and
     `PGID` to the owner of those folders (`id -u`, `id -g`).

3. Create the Authelia secrets and a user:

   ```sh
   ./generate-secrets.sh
   docker run --rm -it authelia/authelia:4.39 authelia crypto hash generate argon2
   ```

   Put the line after `Digest:` into `authelia/users_database.yml` as the user's `password` and
   change the user name, display name and e-mail. Authelia does not start while the placeholder is
   there.

4. Start it and open `https://files.example.com`:

   ```sh
   docker compose up -d
   ```

   You are sent to the Authelia login page; after logging in you see fdash with your roots.

The image tags in `compose.yml` (`caddy:2.11`, `authelia/authelia:4.39`) were current when the
example was written and the example was verified with them. **Pin the versions you have tested**
and upgrade them deliberately; read each project's release notes first, Authelia's configuration in
particular changes between minor versions.

For Traefik or another proxy, keep the same structure: the proxy authenticates every request to
fdash with Authelia (see Authelia's integration guide for your proxy), and fdash has no published
port.

### Verifying the example

`deploy/verify.sh` runs the example end to end on a machine with Docker and needs no DNS or hosts
file: it builds the image, starts a copy of `deploy/` under a test domain on `127.0.0.1:18086` (set
`FDASH_VERIFY_PORT` to change it) with Caddy's local certificate authority, and checks that an
unauthenticated request is redirected to Authelia, that a wrong password is refused, that after
logging in fdash's health, its roots and a listing are reachable, and that fdash publishes no port and
sits only on the internal network. It removes everything it created (`--keep` keeps it).

## Configuration

fdash reads `/config/fdash.yaml` at startup and validates it; an invalid file stops the server with a
message naming the problem. Without the file, the defaults apply and the roots must come from
`FDASH_ROOTS`. Every key with its default:

```yaml
version: 1
server:
  host: 127.0.0.1 # the image sets 0.0.0.0 through FDASH_HOST
  port: 8080
  publicUrl: null # the address users open; used for the Origin check
  logLevel: info
roots: # at least one
  - id: media
    path: /data/media
    writable: true
  - id: backup
    path: /data/backup
    writable: false
jobs:
  maxConcurrent: 4
  maxConcurrentPerRoot: 2
  fastLaneSlots: 2
  retentionDays: 30
  draftExpiryHours: 24
  cancelGraceSeconds: 5
  heartbeatTimeoutSeconds: 15
  verifyCrossDeviceMoveWithChecksum: false
plans:
  ttlMinutes: 30
  maxPerUser: 50
  maxTotalMegabytes: 50
  maxWriteFileKilobytes: 1024 # at most 1024
uploads:
  maxFileMegabytes: 4096
plugins:
  idleShutdownMinutes: 5
  callTimeoutSeconds: 5
  maxHeapMegabytes: 256 # heap limit of each plugin process (host or job sandbox)
  recycleAboveMegabytes: 600 # a plugin host above this resident memory restarts between calls
renditions:
  cacheMegabytes: 1024 # thumbnails kept in <config>/cache/renditions, oldest used go first
  renderTimeoutSeconds: 15
```

Environment variables override single keys, which is convenient in Compose:

| Variable           | Overrides or sets                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `FDASH_HOST`       | `server.host` (the image sets `0.0.0.0`)                                                                              |
| `FDASH_PORT`       | `server.port` (the image sets `8080`)                                                                                 |
| `FDASH_PUBLIC_URL` | `server.publicUrl`                                                                                                    |
| `FDASH_LOG_LEVEL`  | `server.logLevel` (`fatal`, `error`, `warn`, `info`, `debug`, `trace`)                                                |
| `FDASH_ROOTS`      | `roots`, compact: `media=/data/media:rw,backup=/data/backup:ro` (default `rw`; `:rw:windows` declares `windowsNames`) |
| `FDASH_CONFIG`     | Path of the configuration file (image: `/config/fdash.yaml`)                                                          |
| `PUID`, `PGID`     | User and group fdash runs as (image entrypoint, default `1000`)                                                       |

### Volumes

- `/config`: the configuration file, personal settings (`users/`), the job database (`fdash.db`),
  installed plugins and plugin data. Mount a volume or folder here; without one, all state is lost
  with the container. It must be on a local disk (SQLite).
- Your data folders, mounted anywhere (for example under `/data/...`) and listed as roots. Mount a
  folder read-only (`:ro`) when fdash should never change it, and mark the root read-only as well.

### User and group (PUID, PGID)

The files fdash creates in your folders and in `/config` belong to the user it runs as. Choose one of
two ways:

- **`PUID` and `PGID`** (the default way, as in the example): the container starts as root, gives
  `/config` to `PUID:PGID` (only entries that do not belong to them yet, so a normal start changes
  nothing), then drops root with `setpriv` and starts fdash as that user without any capabilities.
  It never changes the owner of your data folders: they must already be readable, and writable where
  you want to write, by that user. `PUID=0` is refused.
- **`user: "1000:1000"`** in Compose (or `docker run --user`): the container never runs as root;
  `PUID` and `PGID` are ignored and the mounted `/config` must already be writable by that user. This
  also works with `cap_drop: [ALL]`.

Job workers and plugin processes are started by fdash and run as the same user.

### Restart policy (required)

Keep `restart: unless-stopped` (or `always`). Installing, upgrading or removing a plugin takes effect
after a controlled restart: the server exits with code 75 and the container's restart policy starts
it again. Without a restart policy the server stays stopped after such a restart.

### Hardening options

The image is tested with these Compose options (all in the example):

- `read_only: true` with `tmpfs: [/tmp]`: fdash writes only to `/config` and to its roots.
- `security_opt: [no-new-privileges:true]`.
- `init: true`: a minimal init process reaps processes left over from a crashed job.

On `docker stop` fdash stops within a second: running jobs end as interrupted, their partial files
are removed at the next start, and they can be resumed. The image has a health check on
`/api/v1/health` (no curl needed).

### Upload size and the reverse proxy

`uploads.maxFileMegabytes` (default 4096, in MiB) is the largest file one upload may send. The web
app knows the limit and refuses a larger file before sending anything, naming the file and the
limit; the server enforces it anyway: a request announcing more is refused before anything is
written, a stream that passes the limit is cut off, and its partial file is removed.

A reverse proxy may have a body limit of its own, smaller than fdash's. Keep it at least as large as
`uploads.maxFileMegabytes`, and let uploads stream instead of buffering them:

- **Caddy** has no body limit by default (the example sets none). To set one, use
  `request_body { max_size 4GiB }` in the fdash site block, before `reverse_proxy`.
- **nginx** refuses bodies over 1 MB by default. In the fdash `location`:
  `client_max_body_size 4g;` and `proxy_request_buffering off;` (stream to fdash instead of
  writing the whole file to the proxy's disk first), and raise `proxy_read_timeout` and
  `proxy_send_timeout` for slow uploads.
- **Traefik** has no body limit unless a `buffering` middleware sets `maxRequestBodyBytes`.

### Content-Security-Policy

fdash sends its own policies; do not add a `Content-Security-Policy` header at the proxy (a
browser enforces every policy it gets, so a second one can break the app). The app is served with
`default-src 'self'`, scripts only from its own files (no inline scripts, no `eval`) and it can
not be framed by other sites. User files are served in a sandbox where no script runs, and plugin
pages in a sandbox with an opaque origin. Security headers such as HSTS belong to the proxy, which
terminates TLS.

## Upgrades

1. Back up `/config` (below).
2. Build or pull the new image, then `docker compose up -d` to recreate the container.

fdash migrates its stored formats at startup when their version changed; jobs that were running
continue as interrupted jobs you can resume. An older version may not read state that a newer one
has migrated, so to go back, restore the backup instead of only starting the older image.

## Backups

Everything fdash keeps is in `/config`: `fdash.yaml`, `users/` (settings, tab sets, bookmarks),
`fdash.db` (jobs, plugin key-value data), `plugins/` and `plugin-data/`. Plugin settings marked
secret are stored there in plain text (mode 0600), so protect the backup like a password store.

Stop the container (`docker compose stop fdash`) and copy the folder, or, while it runs, copy the
JSON files and take the database with SQLite's online backup, for example
`sqlite3 fdash.db ".backup fdash-backup.db"` on the host. Copying `fdash.db` while fdash runs without
its `-wal` file can lose recent jobs.

Restore by putting the files back into an empty `/config` before starting the container; the
entrypoint gives them to `PUID:PGID`.

## Development

- `pnpm install`, then `pnpm check` (types, lint, architecture rules, tests) and `pnpm dev`.
- Desktop app: `pnpm build`, then `pnpm --filter @fdash-app/desktop start` (Electron from
  `apps/desktop`); `xvfb-run -a pnpm test:e2e:desktop` runs its end-to-end test.
- [`AGENTS.md`](AGENTS.md): rules for contributors and coding agents.
- [`docs/architecture.md`](docs/architecture.md): current architecture.
- [`docs/adr/`](docs/adr/): architecture decision records.
- [`docs/testing.md`](docs/testing.md): test suites, UI test rules and the `data-testid` contract.
- [`docs/releasing.md`](docs/releasing.md): versions, tags, draft releases and the published images.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to contribute; every contributor signs the
  [Contributor License Agreement](CLA.md) once.

## License

fdash is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). If you run
a modified fdash for other people over a network, the AGPL requires you to offer them its source
code.

The plugin SDK (`packages/plugin-sdk`), the contracts it re-exports (`packages/contracts`) and the
plugin template (`templates/plugin`) are licensed under the [Apache License 2.0](packages/plugin-sdk/LICENSE),
so plugins may use any licence, open source or proprietary.
