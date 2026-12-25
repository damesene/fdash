//! Counterpart of `packages/adapters-node/src/vfs/write-new-file.ts`.

use std::ffi::OsStr;
use std::io;
use std::sync::Arc;

use fdash_application::ports::{ByteReader, CancelSignal, FileWriter, WriteOptions};
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::{File, FileTime, Folder, ItemKind};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{create_error, fs_error, path_error};
use super::super::watched_root::WatchedRoot;
use super::LocalVfs;
use super::place::Located;
use super::reading::SMALL_FILE_BYTES;
use super::writing::{Confined, already_exists, temporary_name};

/// The first piece of a file; a small one needs no more. After a full piece they get larger.
const FIRST_CHUNK: usize = 64 * 1024;
const LARGEST_CHUNK: usize = 1024 * 1024;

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
    close_error: Option<io::ErrorKind>,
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
}

#[cfg(test)]
mod tests {
    #![expect(
        clippy::disallowed_methods,
        reason = "a test prepares files and looks at them"
    )]

    use std::fs;
    use std::io::ErrorKind;
    use std::path::Path;
    use std::sync::Arc;

    use fdash_application::ports::WriteOptions;
    use fdash_application::testing::test_path;
    use fdash_domain::{DomainErrorCode, RootCapabilities};

    use super::super::{LocalVfs, LocalVfsOptions};
    use super::SMALL_FILE_BYTES;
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
}
