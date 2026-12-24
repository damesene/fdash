//! Counterpart of `packages/adapters-node/src/vfs/local-mutations.ts` and `write-new-file.ts`.

use std::ffi::{OsStr, OsString};
use std::io::{self, ErrorKind};
use std::path::PathBuf;
use std::sync::Arc;

use fdash_application::ports::{ByteReader, CancelSignal, FileWriter, WriteOptions};
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::{File, FileTime, Folder, ItemKind};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{create_error, fs_error, io_error, path_error, resolve_error};
use super::super::platform_names::{os_name, os_names};
use super::super::remove_tree::remove_tree;
use super::super::watched_root::WatchedRoot;
use super::LocalVfs;
use super::place::{Located, Place};
use super::reading::SMALL_FILE_BYTES;

/// The first piece of a file; a small one needs no more. After a full piece they get larger.
const FIRST_CHUNK: usize = 64 * 1024;
const LARGEST_CHUNK: usize = 1024 * 1024;

/// Whether the changed item itself, too, must not be a link below its confinement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Confined {
    Folders,
    FoldersAndItem,
}

/// A file that did not exist and is being written. On a failure, also one reported by closing it, and
/// when cancelled or given up the partial file is removed.
#[derive(Debug)]
pub(super) struct NewFile {
    path: VfsPath,
    into: Located,
    /// What the finished file is renamed over.
    replaces: Option<Located>,
    /// `None` once closed.
    file: Option<File>,
    is_complete: bool,
    written: usize,
    mode: Option<u32>,
    mtime_ms: Option<i64>,
    signal: Option<CancelSignal>,
    disk: Arc<WatchedRoot>,
    /// What closing answers, as a storage that sends the content only then.
    #[cfg(test)]
    close_error: Option<ErrorKind>,
}

impl NewFile {
    fn append(&mut self, bytes: &[u8]) -> Result<(), DomainError> {
        let signal = self.signal.as_ref();
        if signal.is_some_and(CancelSignal::is_cancelled) {
            let message = "Write cancelled";
            return Err(path_error(DomainErrorCode::Cancelled, message, &self.path));
        }
        self.written = self.written.saturating_add(bytes.len());
        let Some(file) = &mut self.file else {
            return Ok(());
        };
        let mut write = || file.write(bytes);
        let result = if self.written <= SMALL_FILE_BYTES {
            self.disk.call(DiskUse::Write, &self.into.place.key, write)
        } else {
            write()
        };
        result.map_err(|error| fs_error(&error, &self.path))
    }

    fn complete(mut self) -> Result<(), DomainError> {
        self.set_attributes()
            .and_then(|()| self.close())
            .map_err(|error| fs_error(&error, &self.path))?;
        if let Some(target) = &self.replaces {
            self.into
                .rename(&self.disk, target, true)
                .map_err(|error| create_error(&error, &self.path))?;
        }
        self.is_complete = true;
        Ok(())
    }

    fn set_attributes(&self) -> io::Result<()> {
        let Some(file) = &self.file else {
            return Ok(());
        };
        let set = |set: &dyn Fn() -> io::Result<()>| {
            self.disk.call(DiskUse::Write, &self.into.place.key, set)
        };
        if let Some(mode) = self.mode {
            set(&|| file.set_mode(mode & 0o7777))?;
        }
        if let Some(ms) = self.mtime_ms {
            set(&|| file.set_modified(FileTime::from_ms(ms)))?;
        }
        Ok(())
    }

    /// A network folder may send what was written only now, and report only now that it did not arrive.
    fn close(&mut self) -> io::Result<()> {
        let Some(file) = self.file.take() else {
            return Ok(());
        };
        let close = || {
            let closed = file.close();
            #[cfg(test)]
            let closed = closed.and(self.close_error.map_or(Ok(()), |kind| Err(kind.into())));
            closed
        };
        if self.written <= SMALL_FILE_BYTES {
            let close = |_: &Folder, _: &OsStr| close();
            self.into.call(&self.disk, DiskUse::Metadata, close)
        } else {
            close()
        }
    }
}

impl FileWriter for NewFile {
    fn write(&mut self, bytes: &[u8]) -> Result<(), DomainError> {
        self.append(bytes)
    }

    fn finish(self: Box<Self>) -> Result<(), DomainError> {
        self.complete()
    }
}

impl Drop for NewFile {
    fn drop(&mut self) {
        if !self.is_complete {
            // The caller learned why it failed or gave it up. What is left has a name that says so.
            let _ = self.close();
            let _ = self.into.remove_file(&self.disk);
        }
    }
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

    pub(super) fn write_file(
        &self,
        path: &VfsPath,
        data: &mut dyn ByteReader,
        options: &WriteOptions,
    ) -> Result<(), DomainError> {
        let mut file = self.new_file(path, options)?;
        let mut buffer = vec![0; FIRST_CHUNK];
        loop {
            let length = data.read(&mut buffer)?;
            let Some(chunk) = buffer.get(..length).filter(|chunk| !chunk.is_empty()) else {
                return file.complete();
            };
            file.append(chunk)?;
            if length == buffer.len() && length < LARGEST_CHUNK {
                buffer.resize(LARGEST_CHUNK, 0);
            }
        }
    }

    /// Without `overwrite` the file is made in place; with it, the content goes to a temporary file
    /// beside it that is renamed over it, so a failure never leaves a half replaced one.
    pub(super) fn new_file(
        &self,
        path: &VfsPath,
        options: &WriteOptions,
    ) -> Result<NewFile, DomainError> {
        let confine_to = options.confine_to.as_ref();
        let target = self.prepare(path, confine_to, Confined::FoldersAndItem)?;
        // Without overwrite nothing is looked up first: making the file refuses what exists.
        let existing = if options.overwrite {
            target.stats(&self.disk).ok()
        } else {
            None
        };
        if existing.is_some_and(|stats| stats.kind == ItemKind::Folder) {
            return Err(already_exists(path));
        }
        let (into, replaces) = if existing.is_some() {
            (target.beside(temporary_name()), Some(target))
        } else {
            (target, None)
        };
        let file = into
            .call(&self.disk, DiskUse::Create, Folder::create_file)
            .map_err(|error| create_error(&error, path))?;
        let has_mode = self.capabilities.supports_posix_permissions;
        Ok(NewFile {
            path: path.clone(),
            into,
            replaces,
            file: Some(file),
            is_complete: false,
            written: 0,
            mode: options.mode.filter(|_| has_mode),
            mtime_ms: options.mtime_ms,
            signal: options.signal.clone(),
            disk: Arc::clone(&self.disk),
            #[cfg(test)]
            close_error: None,
        })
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
#[expect(
    clippy::disallowed_methods,
    reason = "a test prepares files and looks at them"
)]
mod tests {
    use std::ffi::OsString;
    use std::fs;
    use std::io::ErrorKind;
    use std::path::Path;
    use std::sync::Arc;

    use fdash_application::ports::WriteOptions;
    use fdash_application::testing::test_path;
    use fdash_domain::{DomainErrorCode, RootCapabilities};

    use super::super::{LocalVfs, LocalVfsOptions};
    use super::{SMALL_FILE_BYTES, relative};
    use crate::system::SystemClock;

    /// Writes `/media/a` below `disk` to a storage that reports only on close that it is full.
    fn written_to_a_full_storage(disk: &Path, bytes: usize, overwrite: bool) -> DomainErrorCode {
        let vfs = LocalVfs::new(LocalVfsOptions {
            root: test_path("/media"),
            os_path: disk.to_owned(),
            capabilities: RootCapabilities {
                writable: true,
                case_sensitive: true,
                supports_symlinks: false,
                supports_posix_permissions: false,
                name_rules: None,
            },
            clock: Arc::new(SystemClock),
            calls: Arc::default(),
            expected_disk: None,
        });
        let options = WriteOptions {
            overwrite,
            ..WriteOptions::default()
        };
        let mut file = vfs.new_file(&test_path("/media/a"), &options).unwrap();
        file.close_error = Some(ErrorKind::StorageFull);
        file.append(&vec![b'n'; bytes]).unwrap();
        file.complete().unwrap_err().code
    }

    #[test]
    fn a_new_file_whose_content_fails_on_close_is_removed() {
        for bytes in [1, SMALL_FILE_BYTES + 1] {
            let disk = tempfile::tempdir().unwrap();
            let code = written_to_a_full_storage(disk.path(), bytes, false);
            assert_eq!(code, DomainErrorCode::NoSpace);
            assert_eq!(fs::read_dir(disk.path()).unwrap().count(), 0);
        }
    }

    #[test]
    fn a_file_to_overwrite_stays_when_the_new_content_fails_on_close() {
        for bytes in [1, SMALL_FILE_BYTES + 1] {
            let disk = tempfile::tempdir().unwrap();
            fs::write(disk.path().join("a"), "old").unwrap();
            let code = written_to_a_full_storage(disk.path(), bytes, true);
            assert_eq!(code, DomainErrorCode::NoSpace);
            assert_eq!(fs::read(disk.path().join("a")).unwrap(), b"old");
            assert_eq!(fs::read_dir(disk.path()).unwrap().count(), 1);
        }
    }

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
