//! Counterpart of `apps/server/src/composition` and `apps/server/src/main.ts`: the start of the core, and
//! the server, which is the core with the HTTP and WebSocket transport. The desktop app's transport is in
//! `crate::desktop`.

mod core;
mod event_bus;
mod plugin_adapters;
mod run_async;
mod run_server;
mod shutdown;
mod start_core;
mod stop_signals;
mod stores;
mod timers;
mod workers;

pub(crate) use run_async::{end_core, run_async};
pub(crate) use run_server::run_server;
pub(crate) use start_core::{StartCoreOptions, StartedCore, start_core};
pub(crate) use stop_signals::StopSignals;
