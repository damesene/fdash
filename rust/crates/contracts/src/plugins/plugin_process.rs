//! Counterpart of `packages/contracts/src/plugins/plugin-process.ts`.

use std::ffi::{OsStr, OsString};

/// The arguments a plugin process is started with: the plugin, the folder of its package (an
/// operating system path, only for that process) and its server entry relative to the folder.
pub fn plugin_host_args(plugin_id: &str, location: &OsStr, entry: &str) -> [OsString; 3] {
    let argument = |prefix: &str, value: &OsStr| {
        let mut argument = OsString::from(prefix);
        argument.push(value);
        argument
    };
    [
        argument("--fdash-plugin=", plugin_id.as_ref()),
        argument("--plugin-dir=", location),
        argument("--plugin-entry=", entry.as_ref()),
    ]
}
