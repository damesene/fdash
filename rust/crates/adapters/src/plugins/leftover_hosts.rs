//! Counterpart of `packages/adapters-node/src/plugins/leftover-plugin-hosts.ts`.

use std::ffi::OsString;
use std::path::Path;
use std::process;

use fdash_os::process::{is_child_of, kill_process_group, running_processes};

const OWNER_ARG: &str = "--fdash-host-of=";

/// Whose a plugin host is, as its command line says: `<device>:<file number>:<process id>`, the data folder
/// of an fdash and its server. The folder by its numbers, because they tell a copy of it, or a folder of the
/// same name in a container, from the folder itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostOwner {
    folder: String,
}

impl HostOwner {
    /// `None` on a system where plugin hosts end with their server (Windows), and when the folder cannot
    /// be read. It blocks: startup code.
    pub fn of_folder(data_dir: &Path) -> Option<Self> {
        let (device, file) = numbers_of(data_dir)?;
        let folder = format!("{device}:{file}");
        Some(Self { folder })
    }

    /// The argument for the hosts of this process.
    pub(super) fn argument(&self) -> String {
        format!("{OWNER_ARG}{}:{}", self.folder, process::id())
    }

    /// The process id of the server that started this host of our folder; `None` for any other process.
    fn server_of(&self, args: &[OsString], programs: &[String]) -> Option<u32> {
        let mut texts = args.iter().filter_map(|arg| arg.to_str());
        let owner = texts.find_map(|arg| arg.strip_prefix(OWNER_ARG))?;
        let (folder, server) = owner.rsplit_once(':')?;
        let is_ours = folder == self.folder
            && args
                .iter()
                .any(|arg| programs.iter().any(|program| arg == program.as_str()));
        server.parse().ok().filter(|_| is_ours)
    }
}

#[cfg(unix)]
#[expect(clippy::disallowed_methods, reason = "startup code, once")]
fn numbers_of(folder: &Path) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt as _;
    let folder = std::fs::metadata(folder).ok()?;
    Some((folder.dev(), folder.ino()))
}

#[cfg(not(unix))]
fn numbers_of(_: &Path) -> Option<(u64, u64)> {
    None
}

/// Kills the plugin hosts whose server ended without them, and answers their process ids. A host ends when
/// its link does, but one in an endless loop never hears of it. It blocks.
///
/// Two things have to hold, so no host of another fdash is ever hit: the host was started for this data
/// folder, and its parent is no longer the server that started it. A host whose parent cannot be read is
/// left alone. `programs` are the plugin host entry and the executable that runs WebAssembly plugins.
pub fn kill_leftover_hosts(owner: &HostOwner, programs: &[String]) -> Vec<u32> {
    // A system that does not tell its processes has none we could name.
    let running = running_processes().unwrap_or_default();
    let left = running.into_iter().filter(|host| {
        let server = owner.server_of(&host.args, programs);
        server.is_some_and(|server| is_child_of(host.pid, server) == Some(false))
    });
    left.filter(|host| kill_process_group(host).unwrap_or(false))
        .map(|host| host.pid)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_host_is_known_by_its_entry_and_its_data_folder_together() {
        let owner = HostOwner {
            folder: "8:12".into(),
        };
        let server_of = |args: &[&str]| {
            let args: Vec<_> = args.iter().map(OsString::from).collect();
            owner.server_of(&args, &["/app/host.js".into(), "/app/fdash".into()])
        };
        assert_eq!(
            server_of(&["node", "/app/host.js", "--fdash-host-of=8:12:7"]),
            Some(7)
        );
        assert_eq!(
            server_of(&["/app/fdash", "--fdash-plugin=p", "--fdash-host-of=8:12:7"]),
            Some(7)
        );
        for other in [
            ["node", "/other/host.js", "--fdash-host-of=8:12:7"],
            ["node", "/app/host.js", "--fdash-host-of=8:123:7"],
            ["node", "/app/host.js", "--fdash-host-of=18:12:7"],
            ["node", "/app/host.js", "--fdash-host-of=8:12"],
            ["node", "/app/host.js", "--fdash-host-of=8:12:x"],
            ["node", "/app/host.js", "--fdash-plugin=8:12:7"],
        ] {
            assert_eq!(server_of(&other), None, "{other:?}");
        }
    }
}
