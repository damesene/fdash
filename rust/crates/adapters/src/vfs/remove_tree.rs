//! Counterpart of `removeTree` in `packages/adapters-node/src/vfs/local-mutations.ts`.

use std::ffi::{OsStr, OsString};
use std::io;
use std::sync::Arc;
use std::vec::IntoIter;

use fdash_os::fs::{Folder, ItemKind, Stats};

/// How many folders on the way down stay open. A process may not have many files open, and a tree can be
/// deeper than that.
const OPEN_FOLDERS: usize = 32;

/// Removes the folder `name` with everything in it, never through a link. Not watched: it can take long.
/// The way down is kept in a list, not on the stack of the thread, so a tree may be very deep.
pub(super) fn remove_tree(folder: &Folder, name: &OsStr) -> io::Result<()> {
    let mut way = WayDown {
        top: folder,
        above: Vec::new(),
    };
    let mut level = Level::open(folder, name)?;
    loop {
        if let Some(child) = level.left.next() {
            if level.folder.stats_of(&child)?.kind == ItemKind::Folder {
                let below = Level::open(&level.folder, &child)?;
                way.leave(std::mem::replace(&mut level, below))?;
            } else {
                level.folder.remove_file(&child)?;
            }
            continue;
        }
        // Closed first: Windows keeps an open folder.
        let Level { name, folder, .. } = level;
        drop(folder);
        let Some(parent) = way.go_up()? else {
            return way.top.remove_folder(&name);
        };
        parent.folder.remove_folder(&name)?;
        level = parent;
    }
}

/// A folder with the items still to remove from it.
struct Level {
    name: OsString,
    folder: Arc<Folder>,
    left: IntoIter<OsString>,
}

impl Level {
    fn open(parent: &Folder, name: &OsStr) -> io::Result<Self> {
        let folder = parent.folder(name)?;
        Ok(Self {
            name: name.to_owned(),
            left: folder.names()?.into_iter(),
            folder: Arc::new(folder),
        })
    }
}

/// The levels above the one that is being emptied, from the top.
struct WayDown<'f> {
    top: &'f Folder,
    above: Vec<LevelAbove>,
}

struct LevelAbove {
    name: OsString,
    place: Place,
    left: IntoIter<OsString>,
}

enum Place {
    Open(Arc<Folder>),
    /// Known again by these.
    Closed(Stats),
}

impl WayDown<'_> {
    /// Goes down from `level`.
    fn leave(&mut self, level: Level) -> io::Result<()> {
        let far = self.above.len().checked_sub(OPEN_FOLDERS);
        if let Some(far) = far.and_then(|index| self.above.get_mut(index)) {
            far.close()?;
        }
        self.above.push(LevelAbove {
            name: level.name,
            place: Place::Open(level.folder),
            left: level.left,
        });
        Ok(())
    }

    /// The level above, or `None` at the top.
    fn go_up(&mut self) -> io::Result<Option<Level>> {
        if let Some(LevelAbove { place, .. }) = self.above.last()
            && let Place::Closed(_) = place
        {
            self.reopen()?;
        }
        let Some(LevelAbove { name, place, left }) = self.above.pop() else {
            return Ok(None);
        };
        match place {
            Place::Open(folder) => Ok(Some(Level { name, folder, left })),
            Place::Closed(_) => Err(moved_away()),
        }
    }

    /// Opens the last levels again, by their names from the top. A folder that is another one by now, or
    /// a link, ends the removal: nothing in it was to be removed.
    fn reopen(&mut self) -> io::Result<()> {
        let first = self.above.len().saturating_sub(OPEN_FOLDERS);
        let mut reached: Option<Arc<Folder>> = None;
        for (index, level) in self.above.iter_mut().enumerate() {
            let folder = match &level.place {
                Place::Open(folder) => Arc::clone(folder),
                Place::Closed(known) => {
                    let parent = reached.as_deref().unwrap_or(self.top);
                    let folder = parent.folder(&level.name)?;
                    if !folder.stats()?.is_same_item(known) {
                        return Err(moved_away());
                    }
                    Arc::new(folder)
                }
            };
            if index >= first {
                level.place = Place::Open(Arc::clone(&folder));
            }
            reached = Some(folder);
        }
        Ok(())
    }
}

impl LevelAbove {
    fn close(&mut self) -> io::Result<()> {
        if let Place::Open(folder) = &self.place {
            let stats = folder.stats()?;
            // A filesystem without numbers for its items: the folder could not be known again.
            if stats.is_same_item(&stats) {
                self.place = Place::Closed(stats);
            }
        }
        Ok(())
    }
}

fn moved_away() -> io::Error {
    io::Error::other("a folder was replaced while its items were removed")
}

#[cfg(test)]
#[expect(
    clippy::disallowed_methods,
    reason = "a test prepares folders and looks at them"
)]
mod tests {
    use std::ffi::OsStr;
    use std::fs;

    use fdash_os::fs::Root;

    use super::{Level, OPEN_FOLDERS, WayDown};

    /// Goes down a tree in which all but the last folders are closed, lets `meanwhile` change the disk
    /// and goes up again; answers how many levels it reached.
    fn levels_reached(meanwhile: impl FnOnce(&std::path::Path)) -> Result<usize, std::io::Error> {
        let depth = OPEN_FOLDERS + 8;
        let disk = tempfile::tempdir().unwrap();
        let mut path = disk.path().to_owned();
        path.extend(std::iter::repeat_n("d", depth));
        fs::create_dir_all(&path).unwrap();
        let top = Root::open(disk.path()).unwrap().folder(&[]).unwrap();
        let mut way = WayDown {
            top: &top,
            above: Vec::new(),
        };
        let name = OsStr::new("d");
        let mut level = Level::open(&top, name).unwrap();
        for _ in 1..depth {
            let below = Level::open(&level.folder, name).unwrap();
            way.leave(std::mem::replace(&mut level, below)).unwrap();
        }
        drop(level);
        meanwhile(disk.path());
        let mut reached = 0;
        while way.go_up()?.is_some() {
            reached += 1;
        }
        Ok(reached)
    }

    #[test]
    fn comes_back_to_every_folder_it_closed() {
        assert_eq!(levels_reached(|_| ()).unwrap(), OPEN_FOLDERS + 7);
    }

    #[cfg(unix)]
    #[test]
    fn does_not_go_on_in_a_folder_that_took_the_place_of_a_closed_one() {
        // Another folder with the same names below it, and a link to the folder itself.
        let replaced = levels_reached(|disk| {
            fs::rename(disk.join("d"), disk.join("moved")).unwrap();
            fs::create_dir_all(disk.join("d/d/d/d/d/d/d/d/d")).unwrap();
        });
        replaced.unwrap_err();
        let linked = levels_reached(|disk| {
            fs::rename(disk.join("d"), disk.join("moved")).unwrap();
            std::os::unix::fs::symlink("moved", disk.join("d")).unwrap();
        });
        linked.unwrap_err();
    }
}
