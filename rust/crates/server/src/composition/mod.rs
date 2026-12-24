//! Counterpart of `apps/server/src/composition` and `apps/server/src/main.ts`: the start of the core, and
//! the server, which is the core with the HTTP and WebSocket transport.

mod core;
mod event_bus;
mod plugin_adapters;
mod run_server;
mod shutdown;
mod start_core;
mod stores;
mod timers;
mod workers;

pub(crate) use run_server::run_server;
