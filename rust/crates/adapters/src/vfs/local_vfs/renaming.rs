//! Counterpart of `packages/adapters-node/src/vfs/rename-located.ts`.

use std::io::{self, ErrorKind};

use fdash_application::ports::RenameOptions;
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::ItemKind;

use super::super::fs_error::{create_error, fs_error, path_error};
use super::super::platform_names::os_name;
use super::super::watched_root::WatchedRoot;
use super::LocalVfs;
use super::place::Located;
use super::relation::{EntryRelation, relate_entries};
use super::writing::{Confined, already_exists, temporary_name};

impl LocalVfs {
    pub(super) fn rename_item(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError> {
        if from.is_ancestor_of(to) {
            return Err(into_itself(from, to));
        }
        let confine_to = options.confine_to.as_ref();
        let source = self.prepare(from, confine_to, Confined::FoldersAndItem)?;
        // A target in the source's own folder is not located again.
        let target = match to.name() {
            Some(name) if confine_to.is_none() && to.parent() == from.parent() => {
                source.beside(os_name(name, to)?)
            }
            _ => self.prepare(to, confine_to, Confined::FoldersAndItem)?,
        };
        let paths = (from, to);
        rename_located(&self.disk, paths, &source, &target, options.overwrite)
    }
}

pub(in crate::vfs) fn into_itself(from: &VfsPath, to: &VfsPath) -> DomainError {
    let message = "Cannot move a directory into itself";
    two_paths(DomainErrorCode::Cycle, message, from, to)
}

fn two_paths(code: DomainErrorCode, message: &str, from: &VfsPath, to: &VfsPath) -> DomainError {
    DomainError::new(code, message).with_details([
        ("from", from.to_string().into()),
        ("to", to.to_string().into()),
    ])
}

/// Renames one located item to another place (same root, or two roots on one device). A target that
/// exists fails unless `overwrite`, and a folder is never replaced. An item renamed onto its own entry,
/// whatever paths name it, stays as it is; under another case it is renamed. A move across devices or
/// mounts answers `UNSUPPORTED`, so the job runtime falls back to copy, verify, delete.
pub(in crate::vfs) fn rename_located(
    disk: &WatchedRoot,
    (from, to): (&VfsPath, &VfsPath),
    source: &Located,
    target: &Located,
    overwrite: bool,
) -> Result<(), DomainError> {
    let Ok(stats) = source.stats(disk) else {
        return Err(path_error(DomainErrorCode::NotFound, "Not found", from));
    };
    let is_folder = stats.kind == ItemKind::Folder;
    let failed = |error: io::Error| rename_error(&error, from, to, is_folder);
    let Ok(existing) = target.stats(disk) else {
        return source.rename(disk, target, overwrite).map_err(failed);
    };
    let relation = relate_entries(disk, (source, &stats), (target, &existing))
        .map_err(|error| fs_error(&error, to))?;
    match relation {
        EntryRelation::SameEntry => return Ok(()),
        EntryRelation::OwnUnderOtherCase => {
            return rename_own_entry(disk, source, target).map_err(failed);
        }
        EntryRelation::Unclear if rename_if_own_entry(disk, source, target).map_err(failed)? => {
            return Ok(());
        }
        _ => {}
    }
    if !overwrite || existing.kind == ItemKind::Folder {
        return Err(already_exists(to));
    }
    match relation {
        // Another link of the file in the same folder, under another case: it keeps its own name.
        EntryRelation::Unclear => source.remove_file(disk),
        EntryRelation::HardLink => source
            .rename(disk, target, true)
            .and_then(|()| remove_left_name(disk, source)),
        _ => source.rename(disk, target, true),
    }
    .map_err(failed)
}

fn rename_error(error: &io::Error, from: &VfsPath, to: &VfsPath, is_folder: bool) -> DomainError {
    match error.kind() {
        ErrorKind::CrossesDevices => {
            let message = "Source and target are on different devices";
            DomainError::new(DomainErrorCode::Unsupported, message).with_details([
                ("from", from.to_string().into()),
                ("to", to.to_string().into()),
                ("reason", "crossDevice".into()),
            ])
        }
        // For a folder rename(2) uses EINVAL for a target inside the source.
        ErrorKind::InvalidInput if is_folder => into_itself(from, to),
        _ => create_error(error, to),
    }
}

/// rename(2) of one hard link onto another of the same file succeeds and keeps both names; the file
/// then has to lose its old one. It ran first, because it proves that both names are entries the kernel
/// can rename between (it refuses across mounts). Windows removes the old name itself.
fn remove_left_name(disk: &WatchedRoot, source: &Located) -> io::Result<()> {
    match source.remove_file(disk) {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        removed => removed,
    }
}

/// A rename that changes only the case, on a volume that ignores it: rename(2) treats both names as one
/// file and does nothing, so the item goes through a temporary name.
fn rename_own_entry(disk: &WatchedRoot, source: &Located, target: &Located) -> io::Result<()> {
    let temporary = source.beside(temporary_name());
    source.rename(disk, &temporary, false)?;
    move_back_on_error(disk, &temporary, source, |temporary| {
        temporary.rename(disk, &source.beside(target.name.clone()), false)
    })
}

/// For a target that reaches the source's file without an entry of exactly its name (R-B2): `a.txt`
/// renamed to `b.txt` next to a hard link `B.txt` reaches `B.txt`. No case folding of ours could match
/// every volume, so the volume is asked: the source moves to a temporary name and the target is looked
/// at again. Gone, it was the source's own entry seen under another case, and the item is renamed to
/// the target (true). Still there, it is another hard link, and the source gets its name back (false).
fn rename_if_own_entry(disk: &WatchedRoot, source: &Located, target: &Located) -> io::Result<bool> {
    let temporary = source.beside(temporary_name());
    let own = source.beside(target.name.clone());
    source.rename(disk, &temporary, false)?;
    move_back_on_error(disk, &temporary, source, |temporary| {
        if own.stats(disk).is_ok() {
            temporary.rename(disk, source, false)?;
            return Ok(false);
        }
        temporary.rename(disk, &own, false)?;
        Ok(true)
    })
}

fn move_back_on_error<T>(
    disk: &WatchedRoot,
    temporary: &Located,
    source: &Located,
    work: impl FnOnce(&Located) -> io::Result<T>,
) -> io::Result<T> {
    work(temporary).inspect_err(|_| {
        // The first error is the one that tells what went wrong.
        let _ = temporary.rename(disk, source, false);
    })
}
