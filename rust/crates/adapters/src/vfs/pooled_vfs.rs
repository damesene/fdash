//! No counterpart: Node's file calls are asynchronous by themselves (ADR-0040, 1).

use std::pin::pin;
use std::sync::Arc;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{
    BlockingVfs, ByteReader, ByteSource, CancelSignal, FileWriter, ListOptions, OpenedContent,
    ReadOptions, RenameOptions, VfsProvider, WriteOptions,
};
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, Entry, RootCapabilities, VfsPath,
};
use futures_util::{FutureExt as _, StreamExt as _, future, stream};
use tokio::runtime::Handle;
use tokio::sync::Semaphore;

use crate::system::run_blocking;

/// Bytes read at a time.
const CHUNK: usize = 256 * 1024;
/// Bytes collected for one write while the disk is busy with the one before.
const PIECE: usize = 1024 * 1024;

/// Threads for the file calls of the server. A disk that hangs keeps those it was given, so each root
/// has a limit of its own and never holds up another one.
#[derive(Debug)]
pub(super) struct FileThreads(Arc<Semaphore>);

impl FileThreads {
    const PER_ROOT: usize = 16;

    pub(super) fn new() -> Self {
        Self(Arc::new(Semaphore::new(Self::PER_ROOT)))
    }

    /// Runs `work` once a thread is free for it. It must wait for nothing but the disk: whoever waits for
    /// a client here takes the thread from every other request.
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

    /// Opens a file to write, or refuses it before anything of the data is read.
    async fn create(
        &self,
        path: &VfsPath,
        options: WriteOptions,
    ) -> Result<PooledWriter, DomainError> {
        let (vfs, path) = (Arc::clone(&self.vfs), path.clone());
        let threads = Arc::clone(&self.threads);
        let runtime = Handle::current();
        let create = move || {
            Ok(PooledWriter {
                writer: Some(vfs.create(&path, &options)?),
                threads,
                runtime,
            })
        };
        self.threads.run(create).await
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

    async fn free_space(&self, dir: &VfsPath) -> Result<Option<u64>, DomainError> {
        let dir = dir.clone();
        self.run(move |vfs| vfs.free_space(&dir)).await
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
        let signal = options.signal.clone();
        let mut file = self.create(path, options).await?;
        let mut piece = Piece::default();
        loop {
            let mut received = Ok(());
            if piece.chunks.is_empty() && !piece.is_last {
                received = piece.receive(data, signal.as_ref()).await;
            }
            // More data comes while the disk is busy; a disk that fails waits for none.
            let mut next = Piece::default();
            if received.is_ok() {
                if piece.is_last {
                    return file.finish(piece.chunks).await;
                }
                let mut write = pin!(file.write(piece.chunks));
                file = loop {
                    tokio::select! {
                        biased;
                        written = &mut write => break written?,
                        more = next.receive(data, signal.as_ref()),
                            if received.is_ok() && next.has_room() => received = more,
                    }
                };
            }
            if let Err(error) = received {
                file.give_up().await;
                return Err(error);
            }
            piece = next;
        }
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

/// A file that is written in pieces. Between them it holds no thread, so a client that sends nothing
/// more keeps nobody else from the disk.
#[derive(Debug)]
struct PooledWriter {
    /// `None` once it is finished or given up.
    writer: Option<Box<dyn FileWriter>>,
    threads: Arc<FileThreads>,
    runtime: Handle,
}

impl PooledWriter {
    async fn write(mut self, chunks: Vec<Bytes>) -> Result<Self, DomainError> {
        let threads = Arc::clone(&self.threads);
        let write = move || {
            self.write_all(&chunks)?;
            Ok(self)
        };
        threads.run(write).await
    }

    async fn finish(mut self, chunks: Vec<Bytes>) -> Result<(), DomainError> {
        let threads = Arc::clone(&self.threads);
        let finish = move || {
            self.write_all(&chunks)?;
            self.writer.take().map_or(Ok(()), FileWriter::finish)
        };
        threads.run(finish).await
    }

    /// Returns when nothing of the file is left.
    async fn give_up(mut self) {
        if let Some(writer) = self.writer.take() {
            remove_unfinished(writer, Arc::clone(&self.threads)).await;
        }
    }

    /// After a failure nothing of the file is left.
    fn write_all(&mut self, chunks: &[Bytes]) -> Result<(), DomainError> {
        let Some(writer) = &mut self.writer else {
            return Ok(());
        };
        let written = chunks.iter().try_for_each(|chunk| writer.write(chunk));
        if written.is_err() {
            self.writer = None;
        }
        written
    }
}

/// Its request is gone: the file is removed on a thread for files, because a drop must not wait.
impl Drop for PooledWriter {
    fn drop(&mut self) {
        if let Some(writer) = self.writer.take() {
            // At a shutdown it is not run but dropped, and the writer removes the file at once.
            let threads = Arc::clone(&self.threads);
            self.runtime.spawn(remove_unfinished(writer, threads));
        }
    }
}

async fn remove_unfinished(writer: Box<dyn FileWriter>, threads: Arc<FileThreads>) {
    let remove = move || {
        drop(writer);
        Ok(())
    };
    // It fails only at a shutdown, which drops the writer too.
    let _ = threads.run(remove).await;
}

/// What arrived of the data for a write.
#[derive(Debug, Default)]
struct Piece {
    chunks: Vec<Bytes>,
    length: usize,
    /// Nothing follows it.
    is_last: bool,
}

impl Piece {
    fn has_room(&self) -> bool {
        self.length < PIECE && !self.is_last
    }

    /// Waits for data and takes what is there, so a small file is written and closed with one call.
    /// Given up while it waits, it has lost nothing.
    async fn receive(
        &mut self,
        data: &mut ByteSource,
        signal: Option<&CancelSignal>,
    ) -> Result<(), DomainError> {
        let cancelled = async {
            match signal {
                Some(signal) => signal.cancelled().await,
                None => future::pending().await,
            }
        };
        // The data is asked first: its own failure says more than the cancel that may come with it.
        let mut arrived = tokio::select! {
            biased;
            chunk = data.next() => Some(chunk),
            () = cancelled => {
                let message = "Write cancelled";
                return Err(DomainError::new(DomainErrorCode::Cancelled, message));
            }
        };
        while let Some(chunk) = arrived {
            let Some(chunk) = chunk.transpose()? else {
                self.is_last = true;
                break;
            };
            self.length += chunk.len();
            self.chunks.push(chunk);
            if !self.has_room() {
                break;
            }
            arrived = data.next().now_or_never();
        }
        Ok(())
    }
}
