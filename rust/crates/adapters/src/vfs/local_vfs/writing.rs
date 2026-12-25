//! Changes on disk below a root, none through a link that leads out of it.

use std::ffi::{OsStr, OsString};
use std::io::ErrorKind;
use std::path::PathBuf;

use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::{Folder, ItemKind};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{create_error, fs_error, io_error, path_error, resolve_error};
use super::super::platform_names::{os_name, os_names};
use super::super::remove_tree::remove_tree;
use super::LocalVfs;
use super::place::{Located, Place};

/// Whether the changed item itself, too, must not be a link below its confinement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Confined {
    Folders,
    FoldersAndItem,
}

impl LocalVfs {
    pub(super) fn make_folder(
        &self,
        path: &VfsPath,
        confine_to: Option<&VfsPath>,
    ) -> Result<(), DomainError> {
        let target = self.prepare(path, confine_to, Confined::Folders)?;
        target
            .call(&self.disk, DiskUse::Create, Folder::make_folder)
            .map_err(|error| create_error(&error, path))?;
        self.disk.made(&target.place.key.join(&target.name));
        Ok(())
    }

    pub(super) fn make_link(&self, path: &VfsPath, target: &VfsPath) -> Result<(), DomainError> {
        if !self.capabilities.supports_symlinks {
            let message = "This root does not support symlinks";
            let root = self.root.root_key().as_str().into();
            return Err(DomainError::new(DomainErrorCode::Unsupported, message)
                .with_details([("root", root)]));
        }
        if target.root_key() != self.root.root_key() {
            let message = "A symlink target must be in the same root";
            return Err(DomainError::new(DomainErrorCode::OutsideRoot, message)
                .with_details([("target", target.to_string().into())]));
        }
        let located = self.prepare(path, None, Confined::Folders)?;
        let root = self.open_root(path)?;
        let folder = path.parent().unwrap_or_else(|| self.root.clone());
        let names = os_names(&folder)?;
        let from = self
            .follow(&names, || root.real_names(&names))
            .map_err(|error| resolve_error(&error, path))?;
        // A relative link keeps working when the root is mounted elsewhere (another container path).
        let text = relative(&from, &os_names(target)?);
        located
            .call(&self.disk, DiskUse::Create, |folder, name| {
                folder.make_link(name, text.as_os_str())
            })
            .map_err(|error| create_error(&error, path))
    }

    pub(super) fn remove_item(&self, path: &VfsPath, recursive: bool) -> Result<(), DomainError> {
        let target = self.prepare(path, None, Confined::Folders)?;
        let Ok(stats) = target.stats(&self.disk) else {
            return Err(path_error(DomainErrorCode::NotFound, "Not found", path));
        };
        let removed = if stats.kind != ItemKind::Folder {
            target.remove_file(&self.disk)
        } else if recursive {
            remove_tree(&target.place.folder, &target.name)
        } else {
            target.call(&self.disk, DiskUse::Change, Folder::remove_folder)
        };
        removed.map_err(|error| match error.kind() {
            ErrorKind::DirectoryNotEmpty | ErrorKind::AlreadyExists => {
                io_error("Directory is not empty", path, "notEmpty")
            }
            _ => fs_error(&error, path),
        })
    }

    /// The located target of a change: the root is writable, and the confinement holds.
    pub(super) fn prepare(
        &self,
        path: &VfsPath,
        confine_to: Option<&VfsPath>,
        confined: Confined,
    ) -> Result<Located, DomainError> {
        if !self.capabilities.writable {
            let message = "This root is read-only";
            return Err(path_error(DomainErrorCode::RootReadOnly, message, path));
        }
        let located = self.locate(path)?;
        if let Some(confine_to) = confine_to {
            self.check_confined(path, confine_to, confined)?;
        }
        Ok(located)
    }

    /// No existing item between `confine_to` and `path` is a link.
    fn check_confined(
        &self,
        path: &VfsPath,
        confine_to: &VfsPath,
        confined: Confined,
    ) -> Result<(), DomainError> {
        let refused = |message: &str| {
            DomainError::new(DomainErrorCode::OutsideRoot, message).with_details([
                ("path", path.to_string().into()),
                ("confineTo", confine_to.to_string().into()),
            ])
        };
        let Some(below) = confine_to.relative_segments(path) else {
            return Err(refused("The item lies outside its confinement"));
        };
        let checked = match (confined, below.split_last()) {
            (Confined::Folders, Some((_, folders))) => folders,
            _ => below,
        };
        let mut place = self.open_folder(confine_to)?;
        for name in checked {
            let name = os_name(name, path)?;
            let item = Located { place, name };
            match item.stats(&self.disk) {
                Ok(stats) if stats.kind == ItemKind::Link => {
                    return Err(refused("A symlink lies inside the confinement"));
                }
                Ok(stats) if stats.kind == ItemKind::Folder => {}
                // Nothing there, or nothing below it.
                _ => return Ok(()),
            }
            let entered = item.call(&self.disk, DiskUse::Metadata, Folder::folder);
            let Ok(folder) = entered else {
                return Err(refused("A symlink lies inside the confinement"));
            };
            place = Place {
                folder: folder.into(),
                key: item.place.key.join(&item.name),
            };
        }
        Ok(())
    }
}

pub(super) fn already_exists(path: &VfsPath) -> DomainError {
    path_error(DomainErrorCode::AlreadyExists, "Already exists", path)
}

/// A fresh, unlikely name, for content that is renamed into place.
pub(super) fn temporary_name() -> OsString {
    let id = uuid::Uuid::now_v7().as_u64_pair().1;
    format!(".fdash-tmp-{id:016x}").into()
}

/// The way from the folder `from` to `to`, both below one root: up to their common folder, then down;
/// `.` when they are equal.
fn relative(from: &[OsString], to: &[OsString]) -> PathBuf {
    let common = from.iter().zip(to).take_while(|(a, b)| a == b).count();
    let up = from.iter().skip(common).map(|_| OsStr::new(".."));
    let way: PathBuf = up
        .chain(to.iter().skip(common).map(OsString::as_os_str))
        .collect();
    if way.as_os_str().is_empty() {
        PathBuf::from(".")
    } else {
        way
    }
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::path::Path;

    use super::relative;

    #[test]
    fn a_relative_way_goes_up_to_the_common_folder() {
        let way = |from: &[&str], to: &[&str]| {
            let names = |names: &[&str]| names.iter().map(OsString::from).collect::<Vec<_>>();
            relative(&names(from), &names(to))
        };
        assert_eq!(way(&["a", "b"], &["a", "c", "d"]), Path::new("../c/d"));
        assert_eq!(way(&[], &["a"]), Path::new("a"));
        assert_eq!(way(&["a"], &["a"]), Path::new("."));
        assert_eq!(way(&["a", "b"], &["a"]), Path::new(".."));
    }
}
