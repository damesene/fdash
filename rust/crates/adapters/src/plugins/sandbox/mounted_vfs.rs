//! The blocking form of a mount, for the executor (ADR-0040, 1).

use std::fmt;
use std::sync::Arc;

use bytes::Bytes;
use fdash_application::ports::{
    BlockingVfs, ByteReader, ByteSource, BytesReader, FileReplacement, FileWriter, ListOptions, OpenedContent,
    ReadOptions, RenameOptions, VfsProvider, WriteOptions,
};
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, Entry, RootCapabilities, VfsPath,
};
use futures_util::{StreamExt as _, stream};
use tokio::runtime::Handle;

/// A mount whose provider calls run in the job's async runtime. The mount refuses every mutation itself.
#[derive(Debug)]
pub(super) struct MountedVfs {
    mount: Arc<dyn VfsProvider>,
    runtime: Handle,
}

impl MountedVfs {
    pub(super) fn new(mount: Arc<dyn VfsProvider>, runtime: Handle) -> Self {
        Self { mount, runtime }
    }
}

impl BlockingVfs for MountedVfs {
    fn root(&self) -> &VfsPath {
        self.mount.root()
    }

    fn capabilities(&self) -> &RootCapabilities {
        self.mount.capabilities()
    }

    fn list(&self, dir: &VfsPath, options: &ListOptions) -> Result<DirectoryListing, DomainError> {
        self.runtime.block_on(self.mount.list(dir, options.clone()))
    }

    fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        self.runtime.block_on(self.mount.stat(path))
    }

    fn folder_lineage(&self, dir: &VfsPath) -> Result<Vec<String>, DomainError> {
        self.runtime.block_on(self.mount.folder_lineage(dir))
    }

    fn read(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<Box<dyn ByteReader>>, DomainError> {
        let content = self.runtime.block_on(self.mount.read(path, options))?;
        let reader = SourceReader {
            source: content.data,
            rest: Bytes::new(),
            runtime: self.runtime.clone(),
        };
        Ok(OpenedContent {
            data: Box::new(reader),
            opened: content.opened,
        })
    }

    fn free_space(&self, dir: &VfsPath) -> Result<Option<u64>, DomainError> {
        self.runtime.block_on(self.mount.free_space(dir))
    }

    fn mkdir(&self, path: &VfsPath, confine_to: Option<&VfsPath>) -> Result<(), DomainError> {
        self.runtime.block_on(self.mount.mkdir(path, confine_to))
    }

    fn write(
        &self,
        path: &VfsPath,
        _: &mut dyn ByteReader,
        options: &WriteOptions,
    ) -> Result<(), DomainError> {
        let mut nothing: ByteSource = stream::empty().boxed();
        let write = self.mount.write(path, &mut nothing, options.clone());
        self.runtime.block_on(write)
    }

    fn create(
        self: Arc<Self>,
        path: &VfsPath,
        options: &WriteOptions,
    ) -> Result<Box<dyn FileWriter>, DomainError> {
        self.write(path, &mut BytesReader::new(Bytes::new()), options)?;
        let message = "A mount cannot be written in pieces";
        Err(DomainError::new(DomainErrorCode::Unsupported, message))
    }

    fn open_to_replace(&self, path: &VfsPath) -> Result<Box<dyn FileReplacement>, DomainError> {
        let message = "This root is read-only";
        Err(
            DomainError::new(DomainErrorCode::RootReadOnly, message)
                .with_details([("path", path.to_string().into())]),
        )
    }

    fn symlink(&self, path: &VfsPath, target: &VfsPath) -> Result<(), DomainError> {
        self.runtime.block_on(self.mount.symlink(path, target))
    }

    fn rename(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError> {
        let rename = self.mount.rename(from, to, options.clone());
        self.runtime.block_on(rename)
    }

    fn sync(&self, paths: &[VfsPath]) -> Result<(), DomainError> {
        self.runtime.block_on(self.mount.sync(paths))
    }

    fn remove(&self, path: &VfsPath, recursive: bool) -> Result<(), DomainError> {
        self.runtime.block_on(self.mount.remove(path, recursive))
    }
}

struct SourceReader {
    source: ByteSource,
    rest: Bytes,
    runtime: Handle,
}

impl fmt::Debug for SourceReader {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SourceReader")
            .finish_non_exhaustive()
    }
}

impl ByteReader for SourceReader {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        while self.rest.is_empty() {
            match self.runtime.block_on(self.source.next()) {
                Some(chunk) => self.rest = chunk?,
                None => return Ok(0),
            }
        }
        let length = buffer.len().min(self.rest.len());
        let (target, _) = buffer.split_at_mut(length);
        target.copy_from_slice(&self.rest.split_to(length));
        Ok(length)
    }
}
