//! Counterpart of the methods of `in-memory-vfs.ts`: the async form of `blocking.rs`.

use async_trait::async_trait;
use fdash_domain::{DirectoryListing, DomainError, Entry, RootCapabilities, VfsPath};
use futures_util::StreamExt as _;
use futures_util::stream;

use super::InMemoryVfs;
use super::blocking::{check_signal, shrank};
use crate::ports::{
    BlockingVfs, ByteSource, ListOptions, OpenedContent, ReadOptions, RenameOptions, VfsProvider,
    WriteOptions,
};

const CHUNK: usize = 64 * 1024;

#[async_trait]
impl VfsProvider for InMemoryVfs {
    fn root(&self) -> &VfsPath {
        BlockingVfs::root(self)
    }

    fn capabilities(&self) -> &RootCapabilities {
        BlockingVfs::capabilities(self)
    }

    async fn list(
        &self,
        dir: &VfsPath,
        options: ListOptions,
    ) -> Result<DirectoryListing, DomainError> {
        BlockingVfs::list(self, dir, &options)
    }

    async fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        BlockingVfs::stat(self, path)
    }

    async fn folder_lineage(&self, dir: &VfsPath) -> Result<Vec<String>, DomainError> {
        BlockingVfs::folder_lineage(self, dir)
    }

    async fn read(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<ByteSource>, DomainError> {
        let (mut bytes, ends_early, opened) = self.content(path, options)?;
        let chunks = std::iter::from_fn(move || {
            let length = bytes.len().min(CHUNK);
            (length > 0).then(|| Ok(bytes.split_to(length)))
        });
        let failure = ends_early.then(|| Err(shrank()));
        Ok(OpenedContent {
            data: stream::iter(chunks.chain(failure)).boxed(),
            opened: Some(opened),
        })
    }

    async fn free_space(&self, dir: &VfsPath) -> Result<Option<u64>, DomainError> {
        BlockingVfs::free_space(self, dir)
    }

    async fn mkdir(&self, path: &VfsPath, confine_to: Option<&VfsPath>) -> Result<(), DomainError> {
        BlockingVfs::mkdir(self, path, confine_to)
    }

    async fn write(
        &self,
        path: &VfsPath,
        data: &mut ByteSource,
        options: WriteOptions,
    ) -> Result<(), DomainError> {
        self.check_write(path, &options)?;
        let mut content = Vec::new();
        while let Some(chunk) = data.next().await {
            check_signal(options.signal.as_ref(), "Write cancelled")?;
            content.extend_from_slice(&chunk?);
        }
        self.put_file(path, content.into(), &options)
    }

    async fn symlink(&self, path: &VfsPath, target: &VfsPath) -> Result<(), DomainError> {
        BlockingVfs::symlink(self, path, target)
    }

    async fn rename(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: RenameOptions,
    ) -> Result<(), DomainError> {
        BlockingVfs::rename(self, from, to, &options)
    }

    async fn sync(&self, paths: &[VfsPath]) -> Result<(), DomainError> {
        BlockingVfs::sync(self, paths)
    }

    async fn remove(&self, path: &VfsPath, recursive: bool) -> Result<(), DomainError> {
        BlockingVfs::remove(self, path, recursive)
    }

    async fn dispose(&self) {
        self.disposed.push(self.root.root_key().clone());
    }
}
