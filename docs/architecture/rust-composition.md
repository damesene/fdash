# Start and end of the Rust core

Part of the [architecture overview](../architecture.md). `rust/crates/server/src/composition/` is the counterpart
of `apps/server/src/composition/` and `main.ts` (ADR-0040, [plan](../progress/rust-plan.md)).

- **`start_core`** (`start_core.rs`) reads the configuration, chooses the adapters (`stores.rs`, `workers.rs`,
  `plugin_adapters.rs`), wires the core (`core.rs`, the counterpart of `createCore`) and starts it. It takes
  the environment, the installation and what ends the process from its caller, and opens no port, so the
  desktop app can use it with a transport of its own. An operator's mistake is answered as a text.
- **The system.** On Windows the core needs Windows 10 version 1709 or Windows Server 2019: listings ask
  [`NtQueryInformationByName`](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/nf-ntifs-ntqueryinformationbyname)
  for `FileStatInformation`, which exists since then. Before 1703 the core does not start at all.
- **`run_server`** adds what makes it the server: the HTTP transport, the signals and the exit code (0 after a
  signal, 75 for a restart, 1 for a failed start or end).
- **`timers.rs`** runs maintenance at the start and every 10 minutes, and looks for idle plugin hosts (30 s) and
  mounts (15 s). A run never overlaps the one before; one that fails is logged and the next one comes.
  On Linux it also gives freed memory back to the system: glibc keeps what a very large answer needed. It limits
  what stays at the end of a heap once at the start (`keep_little_free_memory` in `fdash-os`) and returns the rest
  every 10 seconds (`return_free_memory`). The allocator of Windows needs neither.

- **`run_desktop`** (`rust/crates/server/src/desktop/`, `fdash-server desktop`) is the core of the desktop app
  ([ADR-0041](../adr/0041-desktop-app-with-a-native-core.md)). The app says over the link where things
  are; of the environment's `FDASH_*` variables only the log level counts. A first start writes `fdash.yaml`. It answers
  `ready` or `failed`, opens no port, and ends when the app asks, when the link closes or after a signal, within 10
  seconds. `AppServer` has a `Window` task per window: JSON route calls side by side and the event protocol, through
  the same `CoreApi` as HTTP. A text longer than a message may be goes as a stream. The event connection of a page that lets
  more than 8 MiB wait is closed, as over a WebSocket. The `fdash:` scheme (`scheme.rs`) serves the stream
  routes of the API through the same `CoreApi::stream` as HTTP, and the web build. A changing request needs the CSRF header and the
  app's own origin. An answer that the page no longer wants ends the work behind it at once, also a download's job that has
  not sent its first bytes. A window's text over 32 MiB and 64 KiB is refused, not gathered.
- **`run_async.rs` and `stop_signals.rs`** are what both share: the threads, the exit code, the signals.

## The end

`Shutdown` runs once, whoever asks: a signal, a restart or a failed start. Later callers wait for the same end.

1. The timers stop.
2. Queued jobs are held and running ones interrupted; their last steps are saved.
3. The transports close, for at most 5 seconds. Meanwhile the mounts close and then the plugin hosts.
4. The database and the cache of renditions close.

The process then ends without waiting for threads that hang in a file call. A second signal ends it at once.

## Child processes

How children are started and linked: [Rust processes](rust-processes.md). A worker is this executable with `--fdash-job=<id>`, unless `FDASH_WORKER_ENTRY` names another one; a script runs
with Node, so each server runs with each worker. A worker inherits no environment, so it is told as
`FDASH_NODE` which Node runs plugin sandboxes. The server looks that up in `PATH` once at its start.
