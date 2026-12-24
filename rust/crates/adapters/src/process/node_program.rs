//! Counterpart of `permissionArgs` in `packages/adapters-node/src/process/fork-process-launcher.ts`.

use std::ffi::OsString;

use fdash_application::ports::ProcessPermissions;

/// Node's flags for its permission model.
pub fn permission_args(permissions: Option<&ProcessPermissions>) -> Vec<String> {
    let Some(permissions) = permissions else {
        return Vec::new();
    };
    let read = permissions
        .fs_read
        .iter()
        .map(|at| format!("--allow-fs-read={at}"));
    let write = permissions
        .fs_write
        .iter()
        .map(|at| format!("--allow-fs-write={at}"));
    let switches = [
        (permissions.allow_network, "--allow-net"),
        (permissions.allow_child_process, "--allow-child-process"),
        (permissions.allow_workers, "--allow-worker"),
    ];
    let switches = switches
        .into_iter()
        .filter(|(on, _)| *on)
        .map(|(_, flag)| flag.to_owned());
    std::iter::once("--permission".to_owned())
        .chain(read)
        .chain(write)
        .chain(switches)
        .collect()
}

/// The arguments of the Node executable for a module, as `fork` orders them.
pub(super) fn node_args(
    entry: &str,
    runtime_args: &[String],
    permissions: Option<&ProcessPermissions>,
    args: &[String],
) -> Vec<OsString> {
    runtime_args
        .iter()
        .cloned()
        .chain(permission_args(permissions))
        .chain([entry.to_owned()])
        .chain(args.iter().cloned())
        .map(OsString::from)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permissions_become_flags_of_node() {
        let permissions = ProcessPermissions {
            fs_read: vec!["/a".to_owned()],
            fs_write: vec!["/b".to_owned()],
            allow_network: true,
            ..ProcessPermissions::default()
        };
        let expected = [
            "--permission",
            "--allow-fs-read=/a",
            "--allow-fs-write=/b",
            "--allow-net",
        ];
        assert_eq!(permission_args(Some(&permissions)), expected);
        assert_eq!(permission_args(None), Vec::<String>::new());
    }
}
