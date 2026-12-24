//! Counterpart of `packages/contracts/src/plugins`: the rules around a plugin's manifest and process.

mod command_categories;
mod manifest;
mod network_allowlist;
mod plugin_process;
pub mod rpc_codes;
mod runtime_method;
mod runtime_paths;

pub use command_categories::{CategorySource, CategoryWarning, command_category_warnings};
pub use manifest::{newer_manifest_version, parse_plugin_manifest};
pub use network_allowlist::{RefusedUrl, allowed_url, network_allows};
pub use plugin_process::{PluginHostArgs, parse_plugin_host_args, plugin_host_args};
pub use runtime_method::RuntimeMethod;
