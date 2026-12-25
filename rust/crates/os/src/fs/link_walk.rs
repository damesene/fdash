//! The real names of a path below a root, and whether a link on the way leads outside.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::io;
use std::path::{Component, Path, PathBuf};

use super::ResolveError;

/// Links followed before the walk gives up and answers "outside" (the safe side).
const MAX_LINK_HOPS: usize = 40;

/// The names of the real path of `names`, seen from the root at `root`, with every link followed.
#[expect(
    clippy::disallowed_methods,
    reason = "this crate makes the system calls"
)]
pub(super) fn real_names(root: &Path, names: &[OsString]) -> Result<Vec<OsString>, ResolveError> {
    let real_root = std::fs::canonicalize(root)?;
    match std::fs::canonicalize(joined(&real_root, names)) {
        Ok(real) => names_below(&real, &real_root).ok_or(ResolveError::Outside),
        // Behind a link out of the root, "not found" or "denied" would tell what exists there (M1-05).
        Err(_) if leads_outside(&real_root, names) => Err(ResolveError::Outside),
        Err(error) => Err(error.into()),
    }
}

pub(super) fn joined(folder: &Path, names: &[OsString]) -> PathBuf {
    let mut path = folder.to_path_buf();
    path.extend(names);
    path
}

/// The names that lead from `root` to `path`, both real paths; none when it is not below.
pub(super) fn names_below(path: &Path, root: &Path) -> Option<Vec<OsString>> {
    let below = path.strip_prefix(root).ok()?;
    Some(below.iter().map(OsString::from).collect())
}

/// Whether a path below `real_root`, which does not resolve, goes through a link out of the root: an
/// ancestor that resolves outside, or a link (also a dangling one) whose target lies outside. Follows
/// every link as the system would. Too many links count as outside.
fn leads_outside(real_root: &Path, names: &[OsString]) -> bool {
    let mut current = real_root.to_path_buf();
    let mut left: VecDeque<OsString> = names.iter().cloned().collect();
    let mut hops = 0;
    while let Some(name) = left.pop_front() {
        let next = match Path::new(&name).components().next() {
            Some(Component::ParentDir) => current.parent().map(Path::to_path_buf),
            Some(Component::Normal(name)) => Some(current.join(name)),
            _ => continue,
        };
        let Some(next) = next.filter(|next| next.starts_with(real_root)) else {
            return true;
        };
        match link_target(&next) {
            // Missing inside the root: an ordinary "not found".
            Err(_) => return false,
            Ok(LinkTarget::NoLink) => current = next,
            Ok(LinkTarget::Unreadable) => return true,
            Ok(LinkTarget::Path(target)) => {
                hops += 1;
                if hops > MAX_LINK_HOPS {
                    return true;
                }
                let below = if target.has_root() {
                    let target = plain(&target);
                    // Outside unless it names the root's real path or something below it.
                    let Some(below) = names_below(&target, &plain(real_root)) else {
                        return true;
                    };
                    current = real_root.to_path_buf();
                    below
                } else {
                    target.iter().map(OsString::from).collect()
                };
                for name in below.into_iter().rev() {
                    left.push_front(name);
                }
            }
        }
    }
    false
}

enum LinkTarget {
    NoLink,
    Unreadable,
    Path(PathBuf),
}

#[expect(
    clippy::disallowed_methods,
    reason = "this crate makes the system calls"
)]
fn link_target(path: &Path) -> io::Result<LinkTarget> {
    if !std::fs::symlink_metadata(path)?.is_symlink() {
        return Ok(LinkTarget::NoLink);
    }
    Ok(std::fs::read_link(path).map_or(LinkTarget::Unreadable, LinkTarget::Path))
}

/// The path without the prefix `\\?\`, which a real path has on Windows and a link's target may not.
fn plain(path: &Path) -> PathBuf {
    let Some(text) = path.to_str() else {
        return path.to_path_buf();
    };
    if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{share}"));
    }
    PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(text))
}
