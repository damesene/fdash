//! Counterpart of `apps/plugin-host` for WebAssembly components: the plugin side of the runtime interface
//! (ADR-0023) in wasmtime instead of Node (ADR-0042). The core cannot tell the two apart: the same link,
//! handshake, messages and errors.

mod calls;
mod compiler;
mod component;
mod engine;
mod host;
mod imports;
mod peer;
mod pending;
mod session;
mod streams;
mod values;
mod wit_error;

pub use compiler::{compatibility, run_compiler};
pub use host::{Ended, HostOptions, run};
