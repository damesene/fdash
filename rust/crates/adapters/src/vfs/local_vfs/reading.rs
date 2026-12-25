//! Reads a file or a part of it.

use std::io;
use std::path::PathBuf;
use std::sync::Arc;

use bytes::Bytes;
use fdash_application::ports::{ByteReader, BytesReader, OpenedContent, OpenedFile, ReadOptions};
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::{File, ItemKind, Stats};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{changed_error, fs_error, path_error, resolve_error};
use super::super::platform_names::os_names;
use super::super::watched_root::WatchedRoot;
use super::LocalVfs;

/// The first part of a file: what a small one is read or written with. Only these calls are watched,
/// because more data can take long on a disk that works.
pub(super) const SMALL_FILE_BYTES: usize = 256 * 1024;

impl LocalVfs {
    /// Opens a file and looks at the opened one. It stays open until the reader is dropped, so what is
    /// read later is the file that was looked at, whatever happens to its name.
    pub(super) fn read_file(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<Box<dyn ByteReader>>, DomainError> {
        let range = options.range.unwrap_or_default();
        if range.end.is_some_and(|end| end < range.start) {
            let message = "Invalid byte range";
            return Err(path_error(DomainErrorCode::ValidationError, message, path));
        }
        let root = self.open_root(path)?;
        let names = os_names(path)?;
        let file = self.follow(&names, || root.file(&names));
        let file = file.map_err(|error| resolve_error(&error, path))?;
        let mut reader = LocalFileReader {
            file,
            disk: Arc::clone(&self.disk),
            folder: path.parent().map_or(Ok(PathBuf::new()), |folder| {
                os_names(&folder).map(|names| names.iter().collect())
            })?,
            path: path.clone(),
            position: range.start,
            end: range.end,
            promised: range.end.unwrap_or(0),
            asked: 0,
        };
        let failed = |error: io::Error| fs_error(&error, path);
        let mut stats = reader.stats().map_err(failed)?;
        if stats.kind != ItemKind::File {
            let message = "Not a file";
            return Err(path_error(DomainErrorCode::ValidationError, message, path));
        }
        if options.now && options.range.is_none() {
            if let Some(content) = reader.read_whole(stats.size).map_err(failed)? {
                let data = Box::new(BytesReader::new(content));
                return Ok(self.opened(data, &stats));
            }
            // It is large or being written, so it is read to its end as usual.
            stats = reader.stats().map_err(failed)?;
        }
        if options.at_most {
            reader.promised = range.end.unwrap_or(stats.size).min(stats.size);
        }
        Ok(self.opened(Box::new(reader), &stats))
    }

    fn opened(
        &self,
        data: Box<dyn ByteReader>,
        stats: &Stats,
    ) -> OpenedContent<Box<dyn ByteReader>> {
        let has_mode = self.capabilities.supports_posix_permissions;
        let opened = OpenedFile {
            size: stats.size,
            mtime_ms: stats.modified.floor_ms(),
            mode: has_mode.then_some(stats.mode),
        };
        let opened = Some(opened);
        OpenedContent { data, opened }
    }
}

/// Reads an open file from `position` up to `end`.
#[derive(Debug)]
struct LocalFileReader {
    file: File,
    disk: Arc<WatchedRoot>,
    /// By this name the disk's answers are remembered.
    folder: PathBuf,
    path: VfsPath,
    position: u64,
    end: Option<u64>,
    /// The file has to reach up to here; when it ends before, it shrank.
    promised: u64,
    /// Bytes asked for so far.
    asked: usize,
}

impl LocalFileReader {
    fn stats(&self) -> io::Result<Stats> {
        let look = || self.file.stats();
        self.disk.call(DiskUse::Metadata, &self.folder, look)
    }

    /// All `size` bytes of a small file, or none when it is larger or has another size by now. Asks for
    /// one byte more than there should be, so a file that grew shows without another call.
    fn read_whole(&self, size: u64) -> io::Result<Option<Bytes>> {
        let Some(size) = usize::try_from(size)
            .ok()
            .filter(|size| *size < SMALL_FILE_BYTES)
        else {
            return Ok(None);
        };
        let mut buffer = vec![0; size + 1];
        let mut length = 0;
        while let Some(room) = buffer.get_mut(length..).filter(|room| !room.is_empty()) {
            let position = u64::try_from(length).map_err(io::Error::other)?;
            let read = || self.file.read_at(room, position);
            let read = self.disk.call(DiskUse::Read, &self.folder, read)?;
            length += read;
            if length == size {
                buffer.truncate(size);
                return Ok(Some(buffer.into()));
            }
            if read == 0 {
                break;
            }
        }
        Ok(None)
    }
}

impl ByteReader for LocalFileReader {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        let left = self.end.map(|end| end.saturating_sub(self.position));
        let left = left.and_then(|left| usize::try_from(left).ok());
        let length = buffer.len().min(left.unwrap_or(usize::MAX));
        let (buffer, _) = buffer.split_at_mut(length);
        if buffer.is_empty() {
            return Ok(0);
        }
        self.asked = self.asked.saturating_add(length);
        let mut read = || self.file.read_at(buffer, self.position);
        let read = if self.asked <= SMALL_FILE_BYTES {
            self.disk.call(DiskUse::Read, &self.folder, read)
        } else {
            read()
        };
        let read = read.map_err(|error| fs_error(&error, &self.path))?;
        if read == 0 && self.position < self.promised {
            // Fewer bytes than announced: fail, so nobody waits for bytes that never come (M1-01).
            let message = "The file shrank while it was read";
            return Err(changed_error(message, &self.path));
        }
        self.position += u64::try_from(read).unwrap_or(u64::MAX);
        Ok(read)
    }
}
