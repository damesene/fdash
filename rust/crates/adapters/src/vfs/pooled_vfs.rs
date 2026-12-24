//! No counterpart: Node's file calls are asynchronous by themselves (ADR-0040, 1).

use std::sync::Arc;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{
    BlockingVfs, ByteReader, ByteSource, ListOptions, OpenedContent, ReadOptions, RenameOptions,
    VfsProvider, WriteOptions,
};
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, Entry, RootCapabilities, VfsPath,
};
use futures_util::StreamExt as _;
use futures_util::stream;
use tokio::sync::{Semaphore, mpsc, oneshot};

use crate::system::run_blocking;

/// Bytes read or handed over at a time.
const CHUNK: usize = 256 * 1024;
/// Chunks that wait for a slow disk while more arrive.
const WAITING_CHUNKS: usize = 2;

/// Threads for the file calls of the server. A disk that hangs keeps those it was given, so each root
/// has a limit of its own and never holds up another one.
#[derive(Debug)]
pub(super) struct FileThreads(Arc<Semaphore>);

impl FileThreads {
    const PER_ROOT: usize = 16;

    pub(super) fn new() -> Self {
        Self(Arc::new(Semaphore::new(Self::PER_ROOT)))
    }

    /// Runs `work` once a thread is free for it.
    pub(super) async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> Result<T, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        // Never closed, so a permit always comes.
        let permit = Arc::clone(&self.0).acquire_owned().await;
        run_blocking(move || {
            let _permit = permit;
            work()
        })
        .await
    }
}

/// A [`BlockingVfs`] for the server.
#[derive(Debug, Clone)]
pub(crate) struct PooledVfs {
    vfs: Arc<dyn BlockingVfs>,
    threads: Arc<FileThreads>,
}

impl PooledVfs {
    pub(crate) fn new(vfs: Arc<dyn BlockingVfs>) -> Self {
        let threads = Arc::new(FileThreads::new());
        Self { vfs, threads }
    }

    pub(super) fn threads(&self) -> &FileThreads {
        &self.threads
    }

    async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce(&dyn BlockingVfs) -> Result<T, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        let vfs = Arc::clone(&self.vfs);
        self.threads.run(move || work(&*vfs)).await
    }
}

#[async_trait]
impl VfsProvider for PooledVfs {
    fn root(&self) -> &VfsPath {
        self.vfs.root()
    }

    fn capabilities(&self) -> &RootCapabilities {
        self.vfs.capabilities()
    }

    async fn list(
        &self,
        dir: &VfsPath,
        options: ListOptions,
    ) -> Result<DirectoryListing, DomainError> {
        let dir = dir.clone();
        self.run(move |vfs| vfs.list(&dir, &options)).await
    }

    async fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        let path = path.clone();
        self.run(move |vfs| vfs.stat(&path)).await
    }

    async fn folder_lineage(&self, dir: &VfsPath) -> Result<Vec<String>, DomainError> {
        let dir = dir.clone();
        self.run(move |vfs| vfs.folder_lineage(&dir)).await
    }

    async fn read(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<ByteSource>, DomainError> {
        let path = path.clone();
        let content = self.run(move |vfs| vfs.read(&path, options)).await?;
        Ok(OpenedContent {
            data: source_of(content.data, Arc::clone(&self.threads)),
            opened: content.opened,
        })
    }

    async fn free_space(&self) -> Result<Option<u64>, DomainError> {
        self.run(|vfs| vfs.free_space()).await
    }

    async fn mkdir(&self, path: &VfsPath, confine_to: Option<&VfsPath>) -> Result<(), DomainError> {
        let (path, confine_to) = (path.clone(), confine_to.cloned());
        self.run(move |vfs| vfs.mkdir(&path, confine_to.as_ref()))
            .await
    }

    async fn write(
        &self,
        path: &VfsPath,
        data: &mut ByteSource,
        options: WriteOptions,
    ) -> Result<(), DomainError> {
        let path = path.clone();
        let (sender, chunks) = mpsc::channel(WAITING_CHUNKS);
        let (want, wanted) = oneshot::channel();
        let mut reader = ChannelReader {
            want: Some(want),
            chunks,
            rest: Bytes::new(),
        };
        let write = self.run(move |vfs| vfs.write(&path, &mut reader, &options));
        let send = async {
            // `ALREADY_EXISTS` is answered before anything of `data` is read.
            if wanted.await.is_err() {
                return;
            }
            while let Ok(room) = sender.reserve().await {
                let chunk = data.next().await;
                let is_end = chunk.is_none();
                room.send(chunk);
                if is_end {
                    return;
                }
            }
        };
        let ((), written) = futures_util::future::join(send, write).await;
        written
    }

    async fn symlink(&self, path: &VfsPath, target: &VfsPath) -> Result<(), DomainError> {
        let (path, target) = (path.clone(), target.clone());
        self.run(move |vfs| vfs.symlink(&path, &target)).await
    }

    async fn rename(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: RenameOptions,
    ) -> Result<(), DomainError> {
        let (from, to) = (from.clone(), to.clone());
        self.run(move |vfs| vfs.rename(&from, &to, &options)).await
    }

    async fn sync(&self, paths: &[VfsPath]) -> Result<(), DomainError> {
        let paths = paths.to_vec();
        self.run(move |vfs| vfs.sync(&paths)).await
    }

    async fn remove(&self, path: &VfsPath, recursive: bool) -> Result<(), DomainError> {
        let path = path.clone();
        self.run(move |vfs| vfs.remove(&path, recursive)).await
    }

    async fn dispose(&self) {
        // Every call opens what it needs and closes it.
    }
}

/// Reads one chunk after another, each on a thread for files.
fn source_of(reader: Box<dyn ByteReader>, threads: Arc<FileThreads>) -> ByteSource {
    stream::unfold(Some(reader), move |reader| {
        let threads = Arc::clone(&threads);
        async move {
            let mut reader = reader?;
            let read = move || {
                let mut buffer = vec![0; CHUNK];
                let length = reader.read(&mut buffer)?;
                buffer.truncate(length);
                Ok((Bytes::from(buffer), reader))
            };
            match threads.run(read).await {
                Ok((chunk, _)) if chunk.is_empty() => None,
                Ok((chunk, reader)) => Some((Ok(chunk), Some(reader))),
                Err(error) => Some((Err(error), None)),
            }
        }
    })
    .boxed()
}

/// The chunks that arrive for a write, and `None` as the end: a sender that is gone without it was
/// dropped with its request, and half a file must not pass for a whole one.
#[derive(Debug)]
struct ChannelReader {
    /// Told at the first read.
    want: Option<oneshot::Sender<()>>,
    chunks: mpsc::Receiver<Option<Result<Bytes, DomainError>>>,
    rest: Bytes,
}

impl ByteReader for ChannelReader {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        if let Some(want) = self.want.take() {
            // Nobody waits for it when the request is gone, which the channel tells below.
            let _ = want.send(());
        }
        while self.rest.is_empty() {
            match self.chunks.blocking_recv() {
                Some(Some(chunk)) => self.rest = chunk?,
                Some(None) => {
                    return Ok(0);
                }
                None => {
                    let message = "Write cancelled";
                    return Err(DomainError::new(DomainErrorCode::Cancelled, message));
                }
            }
        }
        let length = buffer.len().min(self.rest.len());
        let (target, _) = buffer.split_at_mut(length);
        target.copy_from_slice(&self.rest.split_to(length));
        Ok(length)
    }
}
