//! Replaces a file by a new version of itself, which is complete and on the disk before it takes the name.

use std::cell::Cell;
use std::io;
use std::sync::Arc;

use fdash_application::ports::{CancelSignal, FileReplacement, NewTime, NotCarried, OriginalFile};
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::{
    FileTime, HeldFile, ItemKind, NewVersion, NotCarried as Lost, ReplaceError, Stats,
};
use sha2::{Digest as _, Sha256};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{changed_error, create_error, fs_error, io_error, path_error};
use super::super::platform_names::os_name;
use super::super::watched_root::WatchedRoot;
use super::LocalVfs;
use super::place::Located;
use super::reading::SMALL_FILE_BYTES;
use super::syncing::ignore_refusal;
use super::writing::Confined;
use crate::system::retry_while_held;

const CHECK_BUFFER: usize = 1024 * 1024;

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

/// The new version under its temporary name.
#[derive(Debug)]
struct NewPart {
    file: NewVersion,
    place: Located,
    hash: Sha256,
    size: u64,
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
        let named = target.call(&self.disk, DiskUse::Metadata, |_, _| old.name_in_folder());
        if let Some(name) = named.map_err(failed)? {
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

impl LocalReplacement {
    fn error(&self, error: &io::Error) -> DomainError {
        fs_error(error, &self.path)
    }

    fn changed(&self) -> DomainError {
        changed_error("The file was changed meanwhile", &self.path)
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

    /// Makes a call that takes long only for much data, which is not watched then.
    fn call_for<T>(
        &self,
        disk_use: DiskUse,
        bytes_so_far: u64,
        call: impl FnOnce() -> io::Result<T>,
    ) -> io::Result<T> {
        if usize::try_from(bytes_so_far).is_ok_and(|bytes| bytes <= SMALL_FILE_BYTES) {
            self.disk.call(disk_use, &self.target.place.key, call)
        } else {
            call()
        }
    }

    /// Reads the new version again and compares it with what was written.
    fn check_new(&self, new: &NewPart, signal: &CancelSignal) -> Result<(), DomainError> {
        let mut hash = Sha256::new();
        let mut buffer = vec![0; CHECK_BUFFER];
        let mut position = 0;
        loop {
            if signal.is_cancelled() {
                let message = "Write cancelled";
                return Err(path_error(DomainErrorCode::Cancelled, message, &self.path));
            }
            let read = || new.file.read_at(&mut buffer, position);
            let length = self
                .call_for(DiskUse::Read, new.size, read)
                .map_err(|error| self.error(&error))?;
            let Some(read) = buffer.get(..length).filter(|read| !read.is_empty()) else {
                break;
            };
            hash.update(read);
            position += u64::try_from(length).unwrap_or(u64::MAX);
        }
        if position == new.size && hash.finalize() == new.hash.clone().finalize() {
            return Ok(());
        }
        let message = "The disk does not hold what was written; the file was left as it is";
        Err(io_error(message, &self.path, "verifyFailed"))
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

    fn place_error(&self, error: &io::Error) -> DomainError {
        let is_changed = matches!(error.get_ref(), Some(inner) if inner.is::<Changed>());
        if is_changed || error.kind() == io::ErrorKind::NotFound {
            return self.changed();
        }
        create_error(error, &self.path)
    }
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
        self.call_for(DiskUse::Read, self.opened.size, read)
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
        self.new = Some(NewPart {
            file,
            place,
            hash: Sha256::new(),
            size: 0,
        });
        Ok(())
    }

    fn write(&mut self, bytes: &[u8]) -> Result<(), DomainError> {
        let mut new = self.new.take().ok_or_else(|| self.out_of_order())?;
        self.is_sealed = false;
        new.hash.update(bytes);
        new.size += u64::try_from(bytes.len()).unwrap_or(u64::MAX);
        let size = new.size;
        let stored = self.disk.stored(&self.target.place.key, bytes);
        let written = self.call_for(DiskUse::Write, size, || new.file.write(&stored));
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
            let taken = self.call_for(DiskUse::Write, new.size, take);
            taken.map_err(|error| self.error(&error))
        });
        let new = self.new.insert(new);
        let lost = taken?;
        // Not watched: it waits for the disk itself.
        let synced = new.file.sync();
        ignore_refusal(synced, &self.path)?;
        new.file.forget_cached();
        self.check_new(self.new_part()?, signal)?;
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
        .map_err(|error| self.place_error(&error))?;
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

#[cfg(all(test, feature = "disk-faults"))]
mod tests {
    #![expect(
        clippy::disallowed_methods,
        reason = "a test prepares a file and looks at it"
    )]

    use std::fs;
    use std::sync::Arc;

    use fdash_application::ports::{BlockingVfs as _, CancelSource, NewTime};
    use fdash_domain::{EntryName, RootId, VfsPath};

    use super::super::super::disk_faults::DiskFaults;
    use super::super::super::probes::default_capabilities;
    use super::super::{LocalVfs, LocalVfsOptions};
    use crate::system::SystemClock;

    #[test]
    fn a_new_version_that_is_not_what_was_written_does_not_take_the_name() {
        for is_altering in [false, true] {
            let folder = tempfile::tempdir().unwrap();
            fs::write(folder.path().join("a.mp3"), "old").unwrap();
            let root = VfsPath::root(RootId::parse("media").unwrap());
            let path = |name| root.child(&EntryName::parse(name).unwrap());
            let vfs = LocalVfs::new(LocalVfsOptions {
                root: root.clone(),
                os_path: folder.path().to_owned(),
                capabilities: default_capabilities(true),
                expected_disk: None,
                clock: Arc::new(SystemClock),
                calls: Arc::default(),
            });
            if is_altering {
                let dir = folder.path().to_string_lossy().into_owned();
                let faults = [("disk", "altering".to_owned()), ("dir", dir)];
                let faults = faults.map(|(name, value)| (name.to_owned(), value));
                let faults = Arc::new(DiskFaults::new(faults).unwrap());
                vfs.disk().set_faults(faults, folder.path().to_owned());
            }
            let mut new = vfs.open_to_replace(&path("a.mp3")).unwrap();
            new.begin(&path("partial")).unwrap();
            new.write(b"new ").unwrap();
            new.write(b"content").unwrap();
            let sealed = new.seal(NewTime::At(1), &CancelSource::new().signal());
            let expected = if is_altering {
                let details = sealed.unwrap_err().details.unwrap();
                assert_eq!(details.get("reason"), Some(&"verifyFailed".into()));
                // Also a caller that goes on all the same must not lose the file.
                assert!(new.put_in_place().is_err());
                "old"
            } else {
                assert_eq!(sealed, Ok(Vec::new()));
                new.put_in_place().unwrap();
                "new content"
            };
            assert_eq!(
                fs::read_to_string(folder.path().join("a.mp3")).unwrap(),
                expected
            );
            assert!(!folder.path().join("partial").exists());
        }
    }
}
