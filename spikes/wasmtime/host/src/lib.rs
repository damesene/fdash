//! The trial of ADR-0042: a plugin process that runs a Wasm component in wasmtime instead of Node.
//! It speaks the same protocol on the same link, so the core cannot tell.

mod calls;
#[cfg(feature = "compiler")]
pub mod component_cache;
mod imports;
pub mod limits;
mod link;
mod messages;
pub mod plugin;
pub mod process;
mod values;
mod wit_error;
