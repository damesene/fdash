//! The mounts a path lies in and the paths above it, through the file each mount was opened from.

use crate::vfs_path::{MountSpec, VfsPath};

/// Mounts a path lies in, outermost first. Empty for a path in a configured root. The UI builds the
/// breadcrumb from it: `media / a.zip / dir` with `a.zip` leading back to the source folder.
pub fn mount_chain(path: &VfsPath) -> Vec<&MountSpec> {
    let inwards = std::iter::successors(path.mount(), |mount| mount.source.mount());
    let mut chain: Vec<_> = inwards.collect();
    chain.reverse();
    chain
}

/// The path, its ancestors, and for a path in a mount also the source file and its ancestors, up to
/// the configured root. Whatever removes or replaces one of these makes the path unreachable.
pub fn path_lineage(path: &VfsPath) -> impl Iterator<Item = VfsPath> {
    std::iter::successors(Some(path.clone()), |path| {
        path.parent()
            .or_else(|| path.mount().map(|mount| mount.source.clone()))
    })
}
