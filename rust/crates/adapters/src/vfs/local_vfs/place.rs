//! Counterpart of `packages/adapters-node/src/vfs/location.ts`: finding the folder of an item.

use std::ffi::{OsStr, OsString};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::{Folder, ResolveError, Root, Stats};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{io_error, path_error, resolve_error, root_error};
use super::super::platform_names::{os_name, os_names};
use super::super::watched_root::WatchedRoot;
use super::LocalVfs;
use crate::system::retry_while_held;

/// An open folder, and the names that led to it: by these the disk's answers are remembered.
#[derive(Debug, Clone)]
pub(super) struct Place {
    pub(super) folder: Arc<Folder>,
    pub(super) key: PathBuf,
}

/// Where an item is or will be: its folder, which was found inside the root, and its own name there.
#[derive(Debug, Clone)]
pub(in crate::vfs) struct Located {
    pub(super) place: Place,
    pub(in crate::vfs) name: OsString,
}

impl Located {
    pub(super) fn call<T>(
        &self,
        disk: &WatchedRoot,
        disk_use: DiskUse,
        call: impl FnOnce(&Folder, &OsStr) -> T,
    ) -> T {
        disk.call_item(disk_use, &self.place.key, &self.name, || {
            call(&self.place.folder, &self.name)
        })
    }

    pub(in crate::vfs) fn stats(&self, disk: &WatchedRoot) -> io::Result<Stats> {
        self.call(disk, DiskUse::Metadata, Folder::stats_of)
    }

    pub(super) fn remove_file(&self, disk: &WatchedRoot) -> io::Result<()> {
        self.call(disk, DiskUse::Change, Folder::remove_file)
    }

    /// Every rename in a root and between roots. One that may `replace` waits a moment for a file that
    /// another program holds; the pauses are outside the calls, which alone the heartbeat watches.
    pub(super) fn rename(&self, disk: &WatchedRoot, to: &Self, replace: bool) -> io::Result<()> {
        let rename = || {
            self.call(disk, DiskUse::Change, |folder, name| {
                folder.rename(name, &to.place.folder, &to.name, replace)
            })
        };
        disk.rename([&self.name, &to.name], || {
            if replace {
                retry_while_held(rename)
            } else {
                rename()
            }
        })
    }

    /// Another item in the same folder.
    pub(super) fn beside(&self, name: OsString) -> Self {
        let place = self.place.clone();
        Self { place, name }
    }
}

impl LocalVfs {
    #[cfg(feature = "disk-faults")]
    pub(in crate::vfs) fn os_path(&self) -> &Path {
        &self.os_path
    }

    /// Opens the root's folder. Done for each call, so a disk mounted there meanwhile is the one used.
    pub(super) fn open_root(&self, path: &VfsPath) -> Result<Root, DomainError> {
        if path.root_key() != self.root.root_key() {
            let message = "Path belongs to another root";
            return Err(path_error(DomainErrorCode::ValidationError, message, path));
        }
        let open = || Root::open(&self.os_path);
        let root = self.disk.call(DiskUse::Metadata, Path::new(".."), open);
        let failed = |error| root_error(&error, &self.root);
        let root = root.map_err(failed)?;
        if let Some(expected) = self.expected_disk
            && root.device().map_err(failed)? != expected
        {
            let message = "Another disk is connected here now";
            return Err(io_error(message, &self.root, "otherDisk"));
        }
        Ok(root)
    }

    /// Opens the folder at `path`, links followed as long as they stay in the root.
    pub(super) fn open_folder(&self, path: &VfsPath) -> Result<Place, DomainError> {
        let root = self.open_root(path)?;
        self.folder_of(&root, path)
    }

    pub(super) fn folder_of(&self, root: &Root, path: &VfsPath) -> Result<Place, DomainError> {
        let names = os_names(path)?;
        let folder = self.follow(&names, || root.folder(&names));
        Ok(Place {
            folder: Arc::new(folder.map_err(|error| resolve_error(&error, path))?),
            key: names.iter().collect(),
        })
    }

    /// Makes a call that follows the path `names`.
    pub(super) fn follow<T>(
        &self,
        names: &[OsString],
        call: impl FnOnce() -> Result<T, ResolveError>,
    ) -> Result<T, ResolveError> {
        let on_the_way = names.split_last().map_or(names, |(_, folder)| folder);
        let folder: PathBuf = on_the_way.iter().collect();
        self.disk.call(DiskUse::Metadata, &folder, call)
    }

    /// The folder of the item found and opened, its own name not followed; the root itself is refused.
    pub(in crate::vfs) fn locate(&self, path: &VfsPath) -> Result<Located, DomainError> {
        let (Some(name), Some(parent)) = (path.name(), path.parent()) else {
            let message = "A root itself cannot be changed";
            return Err(path_error(DomainErrorCode::ValidationError, message, path));
        };
        // A name no filesystem here can store is refused before anything is asked of the disk.
        let name = os_name(name, path)?;
        let place = self.open_folder(&parent)?;
        Ok(Located { place, name })
    }
}
