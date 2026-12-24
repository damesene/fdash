//! Counterpart of `packages/adapters-node/src/plugins`. Written by package E.

mod claimed_streams;
mod guest_calls;
mod host_calls;
mod host_pool;
pub mod mapping;
mod package_digest;
mod plugin_process;
mod rendition_calls;
mod runtime_peer;
mod stream_bytes;
mod vfs_calls;

pub use host_calls::{GuestMethod, HostCall};
pub use host_pool::{
    ChildPluginHostPool, PluginHostPoolOptions, TrustedWorkerPlugin, plugin_args,
    plugin_permissions,
};
pub use package_digest::plugin_package_digest;
pub use plugin_process::{
    HostImports, Imports, PluginProcess, PluginProcessEvent, PluginProcessListener,
};
