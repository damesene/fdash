//! No counterpart: the Node core kept what a slow reader left unread without a limit.

use std::sync::Arc;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{IncomingStream, StreamError};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

/// How many answers of one plugin process may be read at a time. Each keeps up to 2 MiB unread, and a link ends
/// above 256 MiB: many readers that are only slow must stay below that.
const MOST_OPEN: usize = 100;

/// The answers of a plugin process that are being read.
#[derive(Debug, Clone)]
pub(super) struct OpenReads(Arc<Semaphore>);

/// The right to read one answer, given back when it is dropped.
#[derive(Debug)]
pub(super) struct ReadPermit {
    _held: Option<OwnedSemaphorePermit>,
}

impl Default for OpenReads {
    fn default() -> Self {
        Self(Arc::new(Semaphore::new(MOST_OPEN)))
    }
}

impl OpenReads {
    /// Waits, in the order of the callers, until another answer may be read.
    pub(super) async fn permit(&self) -> ReadPermit {
        // It fails only for a closed semaphore, which this one never is.
        let held = Arc::clone(&self.0).acquire_owned().await.ok();
        ReadPermit { _held: held }
    }
}

/// A stream that counts as being read until it is dropped.
#[derive(Debug)]
pub(super) struct PermittedStream {
    stream: Box<dyn IncomingStream>,
    _permit: ReadPermit,
}

impl PermittedStream {
    pub(super) fn new(stream: Box<dyn IncomingStream>, permit: ReadPermit) -> Self {
        Self {
            stream,
            _permit: permit,
        }
    }
}

#[async_trait]
impl IncomingStream for PermittedStream {
    fn id(&self) -> u32 {
        self.stream.id()
    }

    async fn next(&mut self) -> Option<Result<Bytes, StreamError>> {
        self.stream.next().await
    }

    fn next_blocking(&mut self) -> Option<Result<Bytes, StreamError>> {
        self.stream.next_blocking()
    }
}
