//! Plugin packages on disk, and the processes that run plugins.

mod asset_reader;
#[cfg(test)]
mod builtin_manifests;
mod claimed_streams;
mod compiled_plugins;
mod compiler_process;
mod discovery;
mod guest_calls;
mod host_calls;
mod host_pool;
mod icons;
mod leftover_hosts;
mod manifest;
pub mod mapping;
mod open_reads;
pub mod package;
mod plugin_process;
mod random_bytes;
mod rendition_calls;
mod runtime_peer;
pub mod sandbox;
mod screen_calls;
mod stream_bytes;
mod svg_icon;
mod url_signer;
mod vfs_calls;
mod wasm_program;

pub use asset_reader::FsPluginAssetReader;
pub use compiled_plugins::{CompileFor, CompiledPlugins, PluginCompiler, WasmPlugins};
pub use compiler_process::COMPILER_ARGUMENT;
pub use discovery::FsPluginDiscovery;
pub use host_calls::{GuestMethod, HostCall};
pub use host_pool::{ChildPluginHostPool, PluginHostPoolOptions, plugin_args, plugin_permissions};
pub use leftover_hosts::{HostOwner, kill_leftover_hosts};
pub use plugin_process::{
    HostImports, Imports, PluginProcess, PluginProcessEvent, PluginProcessListener,
};
pub use runtime_peer::runtime_error;
pub use stream_bytes::{StreamReader, send_bytes};
pub use url_signer::{RotatingUrlSigner, URL_KEY_ROTATION_MS};
pub use wasm_program::{WasmPluginArgs, WasmProgram};
