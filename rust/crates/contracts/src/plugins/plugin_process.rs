//! Counterpart of `packages/contracts/src/plugins/plugin-process.ts`.

use std::ffi::{OsStr, OsString};

const PLUGIN_ID: &str = "--fdash-plugin=";
const LOCATION: &str = "--plugin-dir=";
const ENTRY: &str = "--plugin-entry=";

/// What [`plugin_host_args`] wrote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginHostArgs {
    pub plugin_id: String,
    pub location: String,
    pub entry: String,
}

/// The arguments a plugin process is started with: the plugin, the folder of its package (an
/// operating system path, only for that process) and its server entry relative to the folder.
pub fn plugin_host_args(plugin_id: &str, location: &OsStr, entry: &str) -> [OsString; 3] {
    let argument = |prefix: &str, value: &OsStr| {
        let mut argument = OsString::from(prefix);
        argument.push(value);
        argument
    };
    [
        argument(PLUGIN_ID, plugin_id.as_ref()),
        argument(LOCATION, location),
        argument(ENTRY, entry.as_ref()),
    ]
}

/// Reads the arguments [`plugin_host_args`] wrote; `None` when one is missing, empty or not text.
pub fn parse_plugin_host_args(arguments: &[OsString]) -> Option<PluginHostArgs> {
    let value = |prefix: &str| {
        let mut texts = arguments.iter().filter_map(|argument| argument.to_str());
        let value = texts.find_map(|argument| argument.strip_prefix(prefix))?;
        (!value.is_empty()).then(|| value.to_owned())
    };
    Some(PluginHostArgs {
        plugin_id: value(PLUGIN_ID)?,
        location: value(LOCATION)?,
        entry: value(ENTRY)?,
    })
}

#[cfg(test)]
mod tests {
    use std::ffi::OsStr;

    use super::*;

    #[test]
    fn are_read_as_they_were_written() {
        let written = plugin_host_args("p", OsStr::new("/a=b"), "dist/server.wasm");
        let read = parse_plugin_host_args(&written).expect("all are there");
        assert_eq!(
            (&*read.plugin_id, &*read.location, &*read.entry),
            ("p", "/a=b", "dist/server.wasm")
        );
        let [plugin, location, _] = &written;
        assert_eq!(
            parse_plugin_host_args(&[plugin.clone(), location.clone()]),
            None
        );
        let empty = plugin_host_args("p", OsStr::new(""), "e");
        assert_eq!(parse_plugin_host_args(&empty), None);
    }
}
