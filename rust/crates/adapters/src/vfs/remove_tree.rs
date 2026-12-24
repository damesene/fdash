//! Counterpart of `removeTree` in `packages/adapters-node/src/vfs/local-mutations.ts`.

use std::ffi::{OsStr, OsString};
use std::io;
use std::vec::IntoIter;

use fdash_os::fs::{Folder, ItemKind};

/// A folder on the way down, with the items still to remove from it.
struct Level {
    name: OsString,
    folder: Folder,
    left: IntoIter<OsString>,
}

impl Level {
    fn open(parent: &Folder, name: &OsStr) -> io::Result<Self> {
        let folder = parent.folder(name)?;
        Ok(Self {
            name: name.to_owned(),
            left: folder.names()?.into_iter(),
            folder,
        })
    }
}

/// Removes the folder `name` with everything in it, never through a link. Not watched: it can take long.
/// The way down is kept in a list, not on the stack of the thread, so a tree may be very deep.
pub(super) fn remove_tree(folder: &Folder, name: &OsStr) -> io::Result<()> {
    let mut above = Vec::new();
    let mut level = Level::open(folder, name)?;
    loop {
        if let Some(child) = level.left.next() {
            if level.folder.stats_of(&child)?.kind == ItemKind::Folder {
                let below = Level::open(&level.folder, &child)?;
                above.push(std::mem::replace(&mut level, below));
            } else {
                level.folder.remove_file(&child)?;
            }
            continue;
        }
        // Closed first: Windows keeps an open folder.
        let Level {
            name,
            folder: emptied,
            ..
        } = level;
        drop(emptied);
        let Some(parent) = above.pop() else {
            return folder.remove_folder(&name);
        };
        parent.folder.remove_folder(&name)?;
        level = parent;
    }
}
