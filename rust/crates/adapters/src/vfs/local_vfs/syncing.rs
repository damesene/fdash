//! Counterpart of `packages/adapters-node/src/vfs/sync-located.ts`.

use std::collections::HashMap;
use std::io::{self, ErrorKind};
use std::sync::atomic::{AtomicUsize, Ordering};

use fdash_domain::{DomainError, VfsPath};
use fdash_os::fs::{File, Folder, ItemKind};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::fs_error;
use super::super::platform_names::os_name;
use super::LocalVfs;
use super::place::{Located, Place};

/// As many as Node's thread pool has.
const SYNC_THREADS: usize = 4;

/// Windows flushes only a file opened for writing.
const OPEN_USE: DiskUse = if cfg!(windows) {
    DiskUse::Create
} else {
    DiskUse::Metadata
};

impl LocalVfs {
    /// Waits until the content of the files and the entries of all items are on disk. The files are
    /// flushed side by side, so a journaling filesystem can write them with few commits, and every
    /// folder once after them.
    pub(super) fn sync_items(&self, paths: &[VfsPath]) -> Result<(), DomainError> {
        let mut folders: HashMap<VfsPath, (Place, &VfsPath)> = HashMap::new();
        let mut files = Vec::new();
        for path in paths {
            let known = path.parent().and_then(|parent| folders.get(&parent));
            let item = match (known, path.name()) {
                (Some((place, _)), Some(name)) => Located {
                    place: place.clone(),
                    name: os_name(name, path)?,
                },
                _ => self.locate(path)?,
            };
            if let (None, Some(parent)) = (known, path.parent()) {
                folders.insert(parent, (item.place.clone(), path));
            }
            // An item that is gone or no file has no content to wait for.
            let stats = item.stats(&self.disk);
            if !stats.is_ok_and(|stats| stats.kind == ItemKind::File) {
                continue;
            }
            match item.call(&self.disk, OPEN_USE, Folder::file_to_sync) {
                Ok(file) => files.push((file, path)),
                Err(error) => ignore_refusal(Err(error), path)?,
            }
        }
        // Not watched: they wait for the disk itself.
        sync_files(&files)?;
        for (place, path) in folders.values() {
            ignore_refusal(place.folder.sync(), path)?;
        }
        Ok(())
    }
}

fn sync_files(files: &[(File, &VfsPath)]) -> Result<(), DomainError> {
    let next = AtomicUsize::new(0);
    let work = || {
        while let Some((file, path)) = files.get(next.fetch_add(1, Ordering::Relaxed)) {
            ignore_refusal(file.sync(), path)?;
        }
        Ok(())
    };
    let helpers = files.len().min(SYNC_THREADS).saturating_sub(1);
    std::thread::scope(|scope| {
        let helpers: Vec<_> = (0..helpers).map(|_| scope.spawn(work)).collect();
        let mut result = work();
        for helper in helpers {
            let ended = helper.join().unwrap_or_else(|panic| {
                std::panic::resume_unwind(panic);
            });
            result = result.and(ended);
        }
        result
    })
}

/// A filesystem that has no sync request, and an item that may not be opened again (its preserved mode
/// forbids it), do not say that data was lost.
fn ignore_refusal(synced: io::Result<()>, path: &VfsPath) -> Result<(), DomainError> {
    match synced {
        Err(error)
            if !matches!(
                error.kind(),
                ErrorKind::InvalidInput | ErrorKind::Unsupported | ErrorKind::PermissionDenied
            ) =>
        {
            Err(fs_error(&error, path))
        }
        _ => Ok(()),
    }
}
