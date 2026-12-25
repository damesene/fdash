//! Port: the link between two processes, with messages and byte streams (ADR-0014).

use std::fmt;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_json::Json;
use tokio::sync::mpsc;

/// The link is gone: nothing can be sent any more.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LinkClosed;

impl fmt::Display for LinkClosed {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Transport disconnected")
    }
}

impl std::error::Error for LinkClosed {}

/// Why an incoming stream has failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamError {
    Aborted,
    /// Aborted with a number that says why; what it means is up to the two sides.
    Failed(u8),
    Disconnected,
}

impl fmt::Display for StreamError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Aborted | Self::Failed(_) => "Stream aborted by sender",
            Self::Disconnected => "Transport disconnected",
        })
    }
}

impl std::error::Error for StreamError {}

/// A connection to another process: JSON messages plus raw binary streams (brief 7.1, ADR-0014).
/// Both sides of every link use it. What arrives comes as [`LinkEvents`].
///
/// - Messages carry JSON only. Large binary data (over about 1 MiB) never travels in a message but
///   through a stream, whose id a message announces.
/// - When the link is gone, `send` returns false and open streams fail.
///
/// Streams and events have a method that waits in async code and one (`..._blocking`) for the threads
/// of a job in a worker. The second panics in async code.
pub trait MessageTransport: fmt::Debug + Send + Sync {
    /// Sends one message, a JSON text on one line as the contracts write it; false when the link is
    /// closed. Never waits.
    fn send(&self, message: String) -> bool;

    /// The bytes of messages that were sent and are not written yet: how far behind the peer is. Zero on a
    /// transport that hands messages over at once.
    fn waiting_bytes(&self) -> usize {
        0
    }

    /// Waits, blocking, until every message sent before is on its way: the other side gets them even if
    /// this process is killed right after. False when they are lost with the link. As long as the other
    /// side does not read and the link is full, it waits.
    fn wait_until_sent(&self) -> bool;

    /// Opens an outgoing binary stream. Ids are unique per direction.
    fn open_stream(&self) -> Box<dyn OutgoingStream>;

    /// Closes the link after what was sent; the other side sees a disconnect.
    fn close(&self);
}

/// What arrives on a link, in order. Waited for with `recv` or `blocking_recv`.
pub type LinkEvents = mpsc::UnboundedReceiver<LinkEvent>;

/// The memory that something from the other side counts against the limit of its link, until this is dropped. Whoever
/// takes a message keeps it as long as the message, or what came of it, waits to be handled.
#[derive(Debug, Default)]
pub struct Held(Option<(Arc<AtomicUsize>, usize)>);

impl Held {
    /// Adds `bytes` to `memory`.
    pub fn new(memory: &Arc<AtomicUsize>, bytes: usize) -> Self {
        memory.fetch_add(bytes, Ordering::Relaxed);
        Self(Some((Arc::clone(memory), bytes)))
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        if let Some((memory, bytes)) = &self.0 {
            memory.fetch_sub(*bytes, Ordering::Relaxed);
        }
    }
}

#[derive(Debug)]
pub enum LinkEvent {
    Message(Json, Held),
    /// The peer opened a stream. It must be read or dropped: the peer waits until its bytes are taken.
    Stream(Box<dyn IncomingStream>),
    /// What came is not what a link carries, for example the output of a program that writes past its link;
    /// the text says how. The link ends with it: `Disconnected` follows.
    Invalid(String),
    /// The link is gone. Comes once, after every message and with all streams ended.
    Disconnected,
    /// The process at the other end has ended. The last event; only of a process that a
    /// [`super::ProcessLauncher`] started.
    Exited(super::ExitStatus),
}

/// Dropping a stream that was not ended aborts it: the receiver's reading fails.
#[async_trait]
pub trait OutgoingStream: fmt::Debug + Send {
    fn id(&self) -> u32;

    /// Returns when more may be written.
    async fn write(&mut self, chunk: Bytes) -> Result<(), LinkClosed>;
    fn write_blocking(&mut self, chunk: Bytes) -> Result<(), LinkClosed>;

    /// Ends the stream normally, once everything is written.
    async fn end(self: Box<Self>) -> Result<(), LinkClosed>;
    fn end_blocking(self: Box<Self>) -> Result<(), LinkClosed>;

    /// Aborts it as dropping does, and tells the receiver why with a number other than 0. A link that has no place for
    /// it only aborts.
    fn fail(self: Box<Self>, _reason: u8) {}
}

/// Dropping a stream cancels it: its remaining bytes are thrown away.
#[async_trait]
pub trait IncomingStream: fmt::Debug + Send {
    fn id(&self) -> u32;

    /// The next bytes; `None` at the end. After an error the stream has ended.
    async fn next(&mut self) -> Option<Result<Bytes, StreamError>>;
    fn next_blocking(&mut self) -> Option<Result<Bytes, StreamError>>;
}
