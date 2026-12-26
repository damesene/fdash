//! Ports: the blocking form of `VfsProvider` and `RootRegistry`, for the job worker (ADR-0040, 1).

use std::fmt;
use std::sync::Arc;

use fdash_domain::{DirectoryListing, DomainError, Entry, RootCapabilities, RootId, VfsPath};

use crate::listing_pages::PageCursors;

use super::{
    ByteReader, FileReplacement, FileWriter, ListOptions, OpenedContent, ReadOptions,
    RenameOptions, WriteOptions,
};

/// A folder that is listed part by part, for a caller that sends each on before it takes the next one. Nothing is read
/// between two parts, so nobody keeps a thread meanwhile. Every call and the drop may wait for the disk.
pub trait ListingReader: fmt::Debug + Send {
    /// The next entries, `None` after the last ones. All parts together are what [`BlockingVfs::list`] answers, in the
    /// same order; a part may be empty. After a failure it is not read again.
    fn next_part(&mut self) -> Result<Option<Vec<Entry>>, DomainError>;
}

/// A listing that is read already.
#[derive(Debug)]
struct WholeListing(Option<Vec<Entry>>);

impl ListingReader for WholeListing {
    fn next_part(&mut self) -> Result<Option<Vec<Entry>>, DomainError> {
        Ok(self.0.take())
    }
}

/// Access to the files of one root for code that may wait: the job worker, and the thread pool that
/// serves [`VfsProvider`](super::VfsProvider). The methods and their promises are those of
/// `VfsProvider`; only the bytes of a file come and go through a [`ByteReader`].
pub trait BlockingVfs: fmt::Debug + Send + Sync {
    fn root(&self) -> &VfsPath;
    fn capabilities(&self) -> &RootCapabilities;
    fn list(&self, dir: &VfsPath, options: &ListOptions) -> Result<DirectoryListing, DomainError>;
    /// [`BlockingVfs::list`] in parts. Without an own way it reads everything first.
    fn open_listing(
        self: Arc<Self>,
        dir: &VfsPath,
        options: &ListOptions,
    ) -> Result<Box<dyn ListingReader>, DomainError> {
        let mut options = options.clone();
        let mut cursors = PageCursors::default();
        let mut entries = Vec::new();
        loop {
            let page = self.list(dir, &options)?;
            entries.extend(page.entries);
            options.cursor = cursors.follow(dir, options.cursor, page.cursor)?;
            if options.cursor.is_none() {
                return Ok(Box::new(WholeListing(Some(entries))));
            }
        }
    }
    fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError>;
    fn folder_lineage(&self, dir: &VfsPath) -> Result<Vec<String>, DomainError>;
    fn read(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<Box<dyn ByteReader>>, DomainError>;
    fn free_space(&self, dir: &VfsPath) -> Result<Option<u64>, DomainError>;
    fn mkdir(&self, path: &VfsPath, confine_to: Option<&VfsPath>) -> Result<(), DomainError>;
    fn write(
        &self,
        path: &VfsPath,
        data: &mut dyn ByteReader,
        options: &WriteOptions,
    ) -> Result<(), DomainError>;
    /// The first part of [`BlockingVfs::write`], for data that comes in pieces: opens the file, or
    /// refuses it before anything of the data is read.
    fn create(
        self: Arc<Self>,
        path: &VfsPath,
        options: &WriteOptions,
    ) -> Result<Box<dyn FileWriter>, DomainError>;
    /// Opens an existing file to make a new version of it, which replaces it when it is complete
    /// (ADR-0049). A link is refused; a file that a program has open to write, or another job replaces, is
    /// an `IO_ERROR` with the reason `EBUSY`.
    fn open_to_replace(&self, path: &VfsPath) -> Result<Box<dyn FileReplacement>, DomainError>;
    fn symlink(&self, path: &VfsPath, target: &VfsPath) -> Result<(), DomainError>;
    fn rename(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError>;
    fn sync(&self, paths: &[VfsPath]) -> Result<(), DomainError>;
    fn remove(&self, path: &VfsPath, recursive: bool) -> Result<(), DomainError>;
}

/// The roots a job worker was given, with the promises of [`RootRegistry`](super::RootRegistry).
pub trait BlockingRoots: fmt::Debug + Send + Sync {
    /// The provider of a configured root, or `NOT_FOUND` for an unknown id.
    fn provider(&self, id: &RootId) -> Result<Arc<dyn BlockingVfs>, DomainError>;
    fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool;
    fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError>;
    fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError>;
}
