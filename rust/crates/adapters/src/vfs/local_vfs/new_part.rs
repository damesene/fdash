//! The new version of a file under its temporary name, and whether the disk holds what was written to it.

use std::io;

use fdash_application::ports::CancelSignal;
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::NewVersion;
use sha2::{Digest as _, Sha256};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{fs_error, io_error, path_error};
use super::super::watched_root::WatchedRoot;
use super::place::Located;
use super::reading::SMALL_FILE_BYTES;

const CHECK_BUFFER: usize = 1024 * 1024;

#[derive(Debug)]
pub(super) struct NewPart {
    pub(super) file: NewVersion,
    pub(super) place: Located,
    pub(super) size: u64,
    hash: Sha256,
}

impl NewPart {
    pub(super) fn new(file: NewVersion, place: Located) -> Self {
        Self {
            file,
            place,
            size: 0,
            hash: Sha256::new(),
        }
    }

    pub(super) fn write(&mut self, disk: &WatchedRoot, bytes: &[u8]) -> io::Result<()> {
        self.hash.update(bytes);
        self.size += u64::try_from(bytes.len()).unwrap_or(u64::MAX);
        let stored = disk.stored(&self.place.place.key, bytes);
        let write = || self.file.write(&stored);
        call_for(disk, &self.place, DiskUse::Write, self.size, write)
    }

    /// Reads the new version of the file at `path` again and compares it with what was written.
    pub(super) fn check(
        &self,
        disk: &WatchedRoot,
        path: &VfsPath,
        signal: &CancelSignal,
    ) -> Result<(), DomainError> {
        let mut hash = Sha256::new();
        let mut buffer = vec![0; CHECK_BUFFER];
        let mut position = 0;
        loop {
            if signal.is_cancelled() {
                let message = "Write cancelled";
                return Err(path_error(DomainErrorCode::Cancelled, message, path));
            }
            let read = || self.file.read_at(&mut buffer, position);
            let length = call_for(disk, &self.place, DiskUse::Read, self.size, read)
                .map_err(|error| fs_error(&error, path))?;
            let Some(read) = buffer.get(..length).filter(|read| !read.is_empty()) else {
                break;
            };
            hash.update(read);
            position += u64::try_from(length).unwrap_or(u64::MAX);
        }
        if position == self.size && hash.finalize() == self.hash.clone().finalize() {
            return Ok(());
        }
        let message = "The disk does not hold what was written; the file was left as it is";
        Err(io_error(message, path, "verifyFailed"))
    }
}

/// Makes a call that takes long only for much data, which is not watched then.
pub(super) fn call_for<T>(
    disk: &WatchedRoot,
    at: &Located,
    disk_use: DiskUse,
    bytes_so_far: u64,
    call: impl FnOnce() -> io::Result<T>,
) -> io::Result<T> {
    if usize::try_from(bytes_so_far).is_ok_and(|bytes| bytes <= SMALL_FILE_BYTES) {
        disk.call(disk_use, &at.place.key, call)
    } else {
        call()
    }
}
