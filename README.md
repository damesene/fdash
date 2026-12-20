# fdash

fdash ("file dash") is a self-hosted web file manager that runs in a Docker container and is used
from a browser on desktop and on mobile: two keyboard-driven panels with tabs on wide screens, one
swipeable panel on phones, background jobs in isolated processes, and plugins installed without
rebuilding the application.

**Status:** pre-alpha (milestone M0, foundation). See [`docs/brief.md`](docs/brief.md) for the approved plan.

## Running with Docker

See [`docker-compose.example.yml`](docker-compose.example.yml). Two rules matter:

- fdash has no authentication of its own. Run it only behind a reverse proxy that authenticates
  users, on an internal network, and never publish its port.
- Keep `restart: unless-stopped`. Installing, upgrading or removing a plugin takes effect after a
  controlled restart: the server exits with code 75 and the container restart policy starts it
  again. Without a restart policy the server stays stopped after such a restart.

## Documentation

- [`docs/brief.md`](docs/brief.md): implementation brief (v1)
- [`docs/architecture.md`](docs/architecture.md): current architecture
- [`docs/adr/`](docs/adr/): architecture decision records
- [`docs/testing.md`](docs/testing.md): UI test rules and the `data-testid` contract
- [`AGENTS.md`](AGENTS.md): rules for contributors and coding agents
