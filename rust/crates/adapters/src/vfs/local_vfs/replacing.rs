//! Replaces a file by a new version of itself, which is complete and on the disk before it takes the name.

use std::cell::Cell;
use std::ffi::OsString;
use std::io;
use std::sync::Arc;

use fdash_application::ports::{CancelSignal, FileReplacement, NewTime, NotCarried, OriginalFile};
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::{FileTime, HeldFile, ItemKind, NotCarried as Lost, ReplaceError, Stats};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{changed_error, create_error, fs_error, io_error, path_error};
use super::super::platform_names::os_name;
use super::super::watched_root::WatchedRoot;
use super::LocalVfs;
use super::new_part::{NewPart, call_for};
use super::place::Located;
use super::syncing::ignore_refusal;
use super::writing::Confined;
use crate::system::retry_while_held;

/// The old file is held from the moment it is opened to its end, or until its name goes to the new version.
#[derive(Debug)]
struct LocalReplacement {
    path: VfsPath,
    target: Located,
    /// `None` only while the new version takes the name on a filesystem that refuses that for an open file.
    old: Option<HeldFile>,
    opened: Stats,
    is_read_only: bool,
    may_write: bool,
    new: Option<NewPart>,
    is_sealed: bool,
    disk: Arc<WatchedRoot>,
}

impl LocalVfs {
    /// Opens the file at `path` and holds it. A link and anything else that is no file of its own is
    /// refused, also a file whose content the system keeps in a special way.
    pub(super) fn open_replacement(
        &self,
        path: &VfsPath,
    ) -> Result<Box<dyn FileReplacement>, DomainError> {
        let mut target = self.prepare(path, None, Confined::Folders)?;
        let failed = |error: io::Error| fs_error(&error, path);
        // Looked at first: opening a pipe or a device may do something to it.
        let found = target.stats(&self.disk).map_err(failed)?;
        if found.kind != ItemKind::File {
            let message = "Not a file of its own, so it has no content to replace";
            return Err(path_error(DomainErrorCode::ValidationError, message, path));
        }
        // Before it is held: on Windows it cannot be opened to write from then on, not even for this question.
        let may_write = target
            .call(&self.disk, DiskUse::Metadata, |folder, name| {
                folder.may_write(name)
            })
            .map_err(failed)?;
        let old = target
            .call(&self.disk, DiskUse::Read, |folder, name| {
                folder.hold_file(name)
            })
            .map_err(failed)?;
        let look = |_: &_, _: &_| Ok((old.stats()?, old.is_ordinary()?, old.is_read_only()?));
        let (opened, is_ordinary, is_read_only) = target
            .call(&self.disk, DiskUse::Metadata, look)
            .map_err(failed)?;
        // The new version gets the name that the file has, not another case of it that the path may have.
        let named = name_on_disk(&self.disk, &target, &old, &opened);
        if let Some(name) = named.map_err(|error| place_error(&error, path))? {
            target.name = name;
        }
        if opened.kind != ItemKind::File {
            return Err(changed_error("The file was replaced meanwhile", path));
        }
        if !is_ordinary {
            let message =
                "The system keeps this file in a special way (encrypted, or not on this disk)";
            return Err(path_error(DomainErrorCode::Unsupported, message, path));
        }
        Ok(Box::new(LocalReplacement {
            path: path.clone(),
            target,
            old: Some(old),
            opened,
            is_read_only,
            may_write,
            new: None,
            is_sealed: false,
            disk: Arc::clone(&self.disk),
        }))
    }
}

/// The name that the folder has for the file `old`, which was opened as `target`. A file that got another name
/// meanwhile must not be replaced there, so the asked name has to stand for it still. `None`: the asked name.
fn name_on_disk(
    disk: &WatchedRoot,
    target: &Located,
    old: &HeldFile,
    opened: &Stats,
) -> io::Result<Option<OsString>> {
    let found = target.call(disk, DiskUse::Metadata, |_, _| old.name_in_folder())?;
    // Without file numbers nothing tells a renamed file from the asked one.
    if found.is_none() || opened.inode == 0 {
        return Ok(None);
    }
    if target.stats(disk)?.is_same_item(opened) {
        return Ok(found);
    }
    Err(io::Error::other(Changed))
}

impl LocalReplacement {
    fn error(&self, error: &io::Error) -> DomainError {
        fs_error(error, &self.path)
    }

    fn old(&self) -> Result<&HeldFile, DomainError> {
        self.old.as_ref().ok_or_else(|| self.out_of_order())
    }

    fn new_part(&self) -> Result<&NewPart, DomainError> {
        self.new.as_ref().ok_or_else(|| self.out_of_order())
    }

    /// A mistake of the caller, which must not cost anybody a file.
    fn out_of_order(&self) -> DomainError {
        io_error("The new version is not ready", &self.path, "outOfOrder")
    }

    /// Whether the name still stands for the file that was opened, as it was then, and nobody waits to
    /// write to it.
    fn check_old(&self) -> io::Result<()> {
        let is_wanted = self.old.as_ref().map(HeldFile::is_wanted).transpose()?;
        let now = self.target.stats(&self.disk)?;
        let is_same_item = self.opened.inode == 0 || now.is_same_item(&self.opened);
        let is_unchanged = now.kind == ItemKind::File
            && is_same_item
            && now.size == self.opened.size
            && now.modified == self.opened.modified
            && now.changed == self.opened.changed;
        if is_unchanged && is_wanted != Some(true) {
            return Ok(());
        }
        Err(io::Error::other(Changed))
    }

    /// Several tries, each right after a last look at the old file. `is_open` is set when the filesystem
    /// refused it because the old file is open.
    fn rename_new(&self, is_open: &Cell<bool>) -> io::Result<()> {
        retry_while_held(|| {
            self.check_old()?;
            let new = self.new.as_ref().ok_or_else(ended)?;
            let old_name = &self.target.name;
            new.place.call(&self.disk, DiskUse::Change, |folder, name| {
                let replaced = new.file.replace(folder, name, old_name);
                replaced.map_err(
                    |ReplaceError {
                         error,
                         is_for_open_file,
                     }| {
                        is_open.set(is_for_open_file);
                        error
                    },
                )
            })
        })
    }
}

fn place_error(error: &io::Error, path: &VfsPath) -> DomainError {
    let is_changed = matches!(error.get_ref(), Some(inner) if inner.is::<Changed>());
    if is_changed || error.kind() == io::ErrorKind::NotFound {
        return changed_error("The file was changed meanwhile", path);
    }
    create_error(error, path)
}

/// The old file is not what it was.
#[derive(Debug)]
struct Changed;

impl std::fmt::Display for Changed {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("changed")
    }
}

impl std::error::Error for Changed {}

impl FileReplacement for LocalReplacement {
    fn original(&self) -> OriginalFile {
        OriginalFile {
            size: self.opened.size,
            mtime_ms: self.opened.modified.floor_ms(),
            links: Some(self.opened.links),
            is_read_only: self.is_read_only,
            may_write: self.may_write,
        }
    }

    fn read_original(&self, buffer: &mut [u8], position: u64) -> Result<usize, DomainError> {
        let old = self.old()?;
        let read = || old.read_at(buffer, position);
        call_for(
            &self.disk,
            &self.target,
            DiskUse::Read,
            self.opened.size,
            read,
        )
        .map_err(|error| self.error(&error))
    }

    fn begin(&mut self, partial: &VfsPath) -> Result<(), DomainError> {
        let is_beside = self.path.parent().is_some() && partial.parent() == self.path.parent();
        let (Some(name), true) = (partial.name(), is_beside) else {
            let message = "A new version is written beside the file";
            return Err(path_error(
                DomainErrorCode::ValidationError,
                message,
                partial,
            ));
        };
        let place = self.target.beside(os_name(name, partial)?);
        let old = self.old()?;
        let make = |folder: &fdash_os::fs::Folder, name: &_| folder.new_version(name, old);
        let file = place
            .call(&self.disk, DiskUse::Create, make)
            .map_err(|error| create_error(&error, partial))?;
        self.is_sealed = false;
        self.new = Some(NewPart::new(file, place));
        Ok(())
    }

    fn write(&mut self, bytes: &[u8]) -> Result<(), DomainError> {
        let mut new = self.new.take().ok_or_else(|| self.out_of_order())?;
        self.is_sealed = false;
        let written = new.write(&self.disk, bytes);
        // Back before anything returns, so that a failure removes it.
        self.new = Some(new);
        written.map_err(|error| self.error(&error))
    }

    fn seal(
        &mut self,
        time: NewTime,
        signal: &CancelSignal,
    ) -> Result<Vec<NotCarried>, DomainError> {
        let time = match time {
            NewTime::Keep => self.opened.modified,
            NewTime::At(ms) => FileTime::from_ms(ms),
        };
        let mut new = self.new.take().ok_or_else(|| self.out_of_order())?;
        let taken = self.old().and_then(|old| {
            let take = || new.file.take_over(old, time);
            let taken = call_for(&self.disk, &self.target, DiskUse::Write, new.size, take);
            taken.map_err(|error| self.error(&error))
        });
        let new = self.new.insert(new);
        let lost = taken?;
        // Not watched: it waits for the disk itself.
        let synced = new.file.sync();
        ignore_refusal(synced, &self.path)?;
        new.file.forget_cached();
        new.check(&self.disk, &self.path, signal)?;
        self.is_sealed = true;
        Ok(lost.into_iter().map(not_carried).collect())
    }

    fn put_in_place(mut self: Box<Self>) -> Result<(), DomainError> {
        if !self.is_sealed {
            return Err(self.out_of_order());
        }
        let disk = Arc::clone(&self.disk);
        let new = self.new_part()?;
        let names =
            [new.place.name.as_os_str(), self.target.name.as_os_str()].map(ToOwned::to_owned);
        disk.rename([&names[0], &names[1]], || {
            let is_open = Cell::new(false);
            let renamed = self.rename_new(&is_open);
            if renamed.is_err() && is_open.get() {
                // FAT and some network shares replace no file that is open, not even one that only we have
                // open. So it is let go, and looked at again right before the rename. A refusal of any other
                // filesystem (NTFS) means something else, and there the file stays held to the end.
                self.old = None;
                return self.rename_new(&is_open);
            }
            renamed
        })
        .map_err(|error| place_error(&error, &self.path))?;
        // From here on the new version is the file: nothing may remove it.
        let Some(new) = self.new.take() else {
            return Ok(());
        };
        let folder = &self.target.place.folder;
        // Windows writes the rename to the disk with the file, Linux with the folder.
        let synced = if cfg!(windows) {
            new.file.sync()
        } else {
            folder.sync()
        };
        // Not the error itself, which could read as if the file were the old one.
        ignore_refusal(synced, &self.path).map_err(|_| {
            let message = "The file was replaced, but the disk did not confirm that it keeps it";
            io_error(message, &self.path, "notSynced")
        })
    }
}

impl Drop for LocalReplacement {
    fn drop(&mut self) {
        if let Some(NewPart { file, place, .. }) = self.new.take() {
            // The caller learned why it failed or gave it up. What is left has a name that says so.
            let _ = place.call(&self.disk, DiskUse::Change, |folder, name| {
                file.remove(folder, name)
            });
        }
    }
}

fn ended() -> io::Error {
    io::Error::other("The new version is gone")
}

fn not_carried(lost: Lost) -> NotCarried {
    match lost {
        Lost::Owner => NotCarried::Owner,
        Lost::Permissions => NotCarried::Permissions,
        Lost::ExtendedAttributes => NotCarried::ExtendedAttributes,
        Lost::Streams => NotCarried::Streams,
        Lost::Attributes => NotCarried::Attributes,
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use fdash_domain::{EntryName, RootId, VfsPath};
    use fdash_os::fs::Folder;

    use super::super::super::awake_disk::DiskUse;
    use super::super::super::probes::default_capabilities;
    use super::super::writing::Confined;
    use super::super::{LocalVfs, LocalVfsOptions};
    use super::{name_on_disk, place_error};
    use crate::system::SystemClock;

    #[test]
    #[expect(clippy::disallowed_methods, reason = "a test prepares files")]
    fn a_file_that_gets_another_name_is_not_replaced_there() {
        // The asked name is free afterwards, or another file has it.
        for is_taken in [false, true] {
            let folder = tempfile::tempdir().unwrap();
            let at = |name| folder.path().join(name);
            std::fs::write(at("a.mp3"), "old").unwrap();
            let root = VfsPath::root(RootId::parse("media").unwrap());
            // Only Windows is asked for the name, because only there a rename over it changes its case.
            let asked = if cfg!(windows) { "A.MP3" } else { "a.mp3" };
            let asked = root.child(&EntryName::parse(asked).unwrap());
            let vfs = LocalVfs::new(LocalVfsOptions {
                root,
                os_path: folder.path().to_owned(),
                capabilities: default_capabilities(true),
                expected_disk: None,
                clock: Arc::new(SystemClock),
                calls: Arc::default(),
            });
            let target = vfs.prepare(&asked, None, Confined::Folders).unwrap();
            let held = target.call(vfs.disk(), DiskUse::Read, Folder::hold_file);
            let held = held.unwrap();
            let opened = held.stats().unwrap();
            let name = || name_on_disk(vfs.disk(), &target, &held, &opened);
            let expected = cfg!(windows).then(|| "a.mp3".into());
            assert_eq!(name().unwrap(), expected);
            std::fs::rename(at("a.mp3"), at("b.mp3")).unwrap();
            if is_taken {
                std::fs::write(at("a.mp3"), "old").unwrap();
            }
            if !cfg!(windows) {
                assert_eq!(name().unwrap(), None);
                continue;
            }
            let error = place_error(&name().unwrap_err(), &asked);
            assert_eq!(
                error.details.unwrap().get("reason"),
                Some(&"changed".into())
            );
        }
    }
}
