//! Counterpart of `packages/adapters-node/src/vfs/entry-relation.ts`.

use std::ffi::OsStr;
use std::io;
use std::sync::Arc;

use fdash_os::fs::{Folder, ItemKind, Stats};

use super::super::awake_disk::DiskUse;
use super::super::watched_root::WatchedRoot;
use super::place::{Located, Place};

/// How two existing items relate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::vfs) enum EntryRelation {
    /// Different items.
    Other,
    /// One entry of a folder, also when two mounts, links or roots lead to it.
    SameEntry,
    /// One entry, reached under another case of its name.
    OwnUnderOtherCase,
    /// Two entries of one file.
    HardLink,
    /// One file in one folder with several links, and no entry named exactly like the target: only the
    /// volume knows whether the target is the source under another case.
    Unclear,
}

/// Compares the items by device and inode, never by path alone: overlapping roots and bind mounts give
/// one entry several paths. A failure is the error of reading the folder, never a guess.
pub(in crate::vfs) fn relate_entries(
    disk: &WatchedRoot,
    source: (&Located, &Stats),
    target: (&Located, &Stats),
) -> io::Result<EntryRelation> {
    let ((source, source_stats), (target, target_stats)) = (source, target);
    if source_stats.inode == 0 || target_stats.inode == 0 {
        return relate_by_path(disk, source, target);
    }
    if !source_stats.is_same_item(target_stats) {
        return Ok(EntryRelation::Other);
    }
    let one_folder = is_one_folder(disk, &source.place, &target.place);
    if one_folder && source.name == target.name {
        return Ok(EntryRelation::SameEntry);
    }
    // A folder cannot have hard links, so it and a file with one link have a single entry.
    if source_stats.kind == ItemKind::Folder || source_stats.links <= 1 {
        return Ok(if one_folder {
            EntryRelation::OwnUnderOtherCase
        } else {
            EntryRelation::SameEntry
        });
    }
    if !one_folder || has_exact_entry(disk, target)? {
        return Ok(EntryRelation::HardLink);
    }
    Ok(EntryRelation::Unclear)
}

/// Without inodes only the paths can tell; the names count as one when just their case differs.
fn relate_by_path(
    disk: &WatchedRoot,
    source: &Located,
    target: &Located,
) -> io::Result<EntryRelation> {
    let one_folder = source.place.folder.real_path()? == target.place.folder.real_path()?;
    if one_folder && source.name == target.name {
        return Ok(EntryRelation::SameEntry);
    }
    if !one_folder
        || !equal_but_for_case(&source.name, &target.name)
        || has_exact_entry(disk, target)?
    {
        return Ok(EntryRelation::Other);
    }
    Ok(EntryRelation::OwnUnderOtherCase)
}

fn is_one_folder(disk: &WatchedRoot, a: &Place, b: &Place) -> bool {
    if Arc::ptr_eq(&a.folder, &b.folder) {
        return true;
    }
    let look = |place: &Place| {
        disk.call(DiskUse::Metadata, &place.key, || {
            Folder::stats(&place.folder)
        })
    };
    matches!((look(a), look(b)), (Ok(a), Ok(b)) if a.is_same_item(&b))
}

/// Whether two names differ at most in the case of their letters.
pub(in crate::vfs) fn equal_but_for_case(a: &OsStr, b: &OsStr) -> bool {
    a == b || a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

/// Whether the folder lists an entry named exactly like the target. A listing that fails is an error:
/// a wrong answer would rename a hard link through a temporary name and leave the source there.
fn has_exact_entry(disk: &WatchedRoot, target: &Located) -> io::Result<bool> {
    let place = &target.place;
    let names = disk.call(DiskUse::Listing, &place.key, || place.folder.names())?;
    Ok(names.contains(&target.name))
}
