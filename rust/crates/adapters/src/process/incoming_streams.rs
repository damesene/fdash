//! Counterpart of `IncomingQueue` in `packages/adapters-node/src/process/stream-transport.ts`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{IncomingStream, StreamError};
use fdash_contracts::MAX_BUFFERED_BYTES;
use tokio::sync::mpsc;

type Part = Result<Bytes, StreamError>;

/// What may be read above [`MAX_BUFFERED_BYTES`] once the peer is gone. All it can have left is what the
/// pipe holds (hundreds of KiB) and the chunks it was writing, so only a peer that goes on writing after
/// it closed its messages reaches this.
const LAST_BYTES: u64 = MAX_BUFFERED_BYTES;

/// How many bytes that nobody has read yet a link may hold.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub enum UnreadLimit {
    /// [`MAX_BUFFERED_BYTES`] over all streams: above it the pipe is not read, which holds up every stream
    /// of the direction.
    #[default]
    Shared,
    /// So many bytes on each stream, for a protocol with credit: the pipe is always read, and a peer
    /// that sends more breaks the protocol, which ends the link.
    PerStream(u64),
}

/// The peer sent more on a stream than [`UnreadLimit::PerStream`] allows.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct TooManyUnread;

/// The bytes that wait to be read, over all streams of a link.
#[derive(Debug, Default)]
struct Buffered {
    bytes: Mutex<Count>,
    fewer: Condvar,
}

#[derive(Debug, Default)]
struct Count {
    bytes: u64,
    /// How much more than [`MAX_BUFFERED_BYTES`] may wait.
    more: u64,
    /// The link is gone: nobody waits any more.
    ended: bool,
}

impl Count {
    fn is_over(&self) -> bool {
        self.bytes > MAX_BUFFERED_BYTES + self.more
    }

    fn is_over_half(&self) -> bool {
        self.bytes > MAX_BUFFERED_BYTES / 2 + self.more
    }
}

impl Buffered {
    fn lock(&self) -> MutexGuard<'_, Count> {
        self.bytes.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn remove(&self, bytes: usize) {
        let mut count = self.lock();
        count.bytes = count.bytes.saturating_sub(length(bytes));
        if !count.is_over_half() {
            self.fewer.notify_all();
        }
    }
}

fn length(bytes: usize) -> u64 {
    u64::try_from(bytes).unwrap_or(u64::MAX)
}

/// The streams a peer is sending, by id. Only the thread that reads the pipe adds to them.
#[derive(Debug, Default)]
pub(super) struct IncomingStreams {
    open: Mutex<HashMap<u32, Open>>,
    buffered: Arc<Buffered>,
    limit: UnreadLimit,
}

#[derive(Debug, Clone)]
struct Open {
    parts: mpsc::UnboundedSender<Part>,
    /// The bytes of this stream that wait to be read.
    unread: Arc<AtomicU64>,
}

/// What the first frame of a stream makes: the stream for its reader.
type Opened = Option<Box<dyn IncomingStream>>;

impl IncomingStreams {
    pub(super) fn new(limit: UnreadLimit) -> Self {
        Self {
            limit,
            ..Self::default()
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<u32, Open>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Bytes of a stream. Answers the stream when it is new.
    pub(super) fn data(&self, id: u32, bytes: Bytes) -> Result<Opened, TooManyUnread> {
        let count = bytes.len();
        self.buffered.lock().bytes += length(count);
        let (open, stream) = self.stream(id);
        let unread = open.unread.fetch_add(length(count), Ordering::Relaxed) + length(count);
        if open.parts.send(Ok(bytes)).is_err() {
            // Cancelled by its reader: what is still on the way counts neither for the link nor
            // against the peer.
            self.buffered.remove(count);
        } else if matches!(self.limit, UnreadLimit::PerStream(most) if unread > most) {
            return Err(TooManyUnread);
        }
        Ok(stream)
    }

    /// The end of a stream. Answers the stream when it is new.
    pub(super) fn finish(&self, id: u32, error: Option<StreamError>) -> Opened {
        let (open, stream) = self.stream(id);
        if let Some(error) = error {
            // A reader that has cancelled does not care.
            let _cancelled = open.parts.send(Err(error));
        }
        self.lock().remove(&id);
        stream
    }

    fn stream(&self, id: u32) -> (Open, Opened) {
        let mut streams = self.lock();
        if let Some(open) = streams.get(&id) {
            return (open.clone(), None);
        }
        let (sender, parts) = mpsc::unbounded_channel();
        let open = Open {
            parts: sender,
            unread: Arc::default(),
        };
        streams.insert(id, open.clone());
        let stream = Stream {
            id,
            parts,
            unread: Arc::clone(&open.unread),
            buffered: Arc::clone(&self.buffered),
        };
        (open, Some(Box::new(stream)))
    }

    /// Holds up the reader of the pipe while too many bytes wait, until half of them are read.
    pub(super) fn wait_for_readers(&self) {
        if self.limit != UnreadLimit::Shared {
            return;
        }
        let count = self.buffered.lock();
        if count.is_over() {
            let fewer = &self.buffered.fewer;
            let waiting = fewer.wait_while(count, |count| count.is_over_half() && !count.ended);
            drop(waiting);
        }
    }

    /// The peer is gone: the pipe is read to its end however slow the readers are, or a slow one would
    /// lose the end of a stream that the peer completed.
    pub(super) fn peer_gone(&self) {
        self.buffered.lock().more = LAST_BYTES;
        self.buffered.fewer.notify_all();
    }

    /// The link is gone: every open stream fails.
    pub(super) fn disconnect(&self) {
        for (_, open) in self.lock().drain() {
            let _cancelled = open.parts.send(Err(StreamError::Disconnected));
        }
        self.buffered.lock().ended = true;
        self.buffered.fewer.notify_all();
    }
}

#[derive(Debug)]
struct Stream {
    id: u32,
    parts: mpsc::UnboundedReceiver<Part>,
    unread: Arc<AtomicU64>,
    buffered: Arc<Buffered>,
}

impl Stream {
    fn taken(&self, part: Option<Part>) -> Option<Part> {
        if let Some(Ok(bytes)) = &part {
            // Before the reader can grant the peer new credit for them.
            self.unread
                .fetch_sub(length(bytes.len()), Ordering::Relaxed);
            self.buffered.remove(bytes.len());
        }
        part
    }
}

#[async_trait]
impl IncomingStream for Stream {
    fn id(&self) -> u32 {
        self.id
    }

    async fn next(&mut self) -> Option<Part> {
        let part = self.parts.recv().await;
        self.taken(part)
    }

    fn next_blocking(&mut self) -> Option<Part> {
        let part = self.parts.blocking_recv();
        self.taken(part)
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        self.parts.close();
        while let Ok(part) = self.parts.try_recv() {
            self.taken(Some(part));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(bytes: usize) -> Bytes {
        Bytes::from(vec![7; bytes])
    }

    fn data(streams: &IncomingStreams, id: u32, bytes: usize) -> Opened {
        streams.data(id, part(bytes)).expect("within the limit")
    }

    #[test]
    fn a_stream_ends_after_its_bytes() {
        let streams = IncomingStreams::default();
        let mut stream = data(&streams, 1, 3).expect("a new stream");
        assert!(data(&streams, 1, 2).is_none());
        assert!(streams.finish(1, None).is_none());
        assert_eq!(stream.next_blocking(), Some(Ok(part(3))));
        assert_eq!(stream.next_blocking(), Some(Ok(part(2))));
        assert_eq!(stream.next_blocking(), None);
        assert_eq!(streams.buffered.lock().bytes, 0);
    }

    #[test]
    fn an_aborted_and_a_disconnected_stream_fail_after_their_bytes() {
        let streams = IncomingStreams::default();
        let mut aborted = data(&streams, 1, 1).expect("a new stream");
        let mut open = data(&streams, 2, 1).expect("a new stream");
        streams.finish(1, Some(StreamError::Aborted));
        streams.disconnect();
        for (stream, error) in [
            (&mut aborted, StreamError::Aborted),
            (&mut open, StreamError::Disconnected),
        ] {
            assert_eq!(stream.next_blocking(), Some(Ok(part(1))));
            assert_eq!(stream.next_blocking(), Some(Err(error)));
            assert_eq!(stream.next_blocking(), None);
        }
    }

    #[test]
    fn a_dropped_stream_gives_its_bytes_free_and_is_not_offered_again() {
        let streams = IncomingStreams::default();
        drop(data(&streams, 1, 10));
        assert!(data(&streams, 1, 5).is_none());
        assert_eq!(streams.buffered.lock().bytes, 0);
    }

    #[test]
    fn the_pipe_waits_while_too_much_is_unread() {
        let streams = IncomingStreams::default();
        let half = usize::try_from(MAX_BUFFERED_BYTES / 2).expect("a size");
        let mut stream = data(&streams, 1, half).expect("a new stream");
        data(&streams, 1, half);
        streams.wait_for_readers();
        data(&streams, 1, 1);
        std::thread::scope(|scope| {
            let waiting = scope.spawn(|| {
                streams.wait_for_readers();
                streams.buffered.lock().bytes
            });
            stream.next_blocking();
            stream.next_blocking();
            let left = waiting.join().expect("the reader goes on");
            assert!(left <= MAX_BUFFERED_BYTES, "{left}");
        });
    }

    #[test]
    fn once_the_peer_is_gone_its_last_bytes_wait_for_no_reader() {
        let streams = IncomingStreams::default();
        let most = usize::try_from(MAX_BUFFERED_BYTES).expect("a size");
        let mut stream = data(&streams, 1, most + 1).expect("a new stream");
        std::thread::scope(|scope| {
            let waiting = scope.spawn(|| streams.wait_for_readers());
            // Nobody has read anything.
            streams.peer_gone();
            waiting.join().expect("the pipe is read on");
            data(&streams, 1, most - 1);
            streams.wait_for_readers();
            // A peer that goes on writing is held up as before.
            data(&streams, 1, 1);
            let waiting = scope.spawn(|| {
                streams.wait_for_readers();
                streams.buffered.lock().bytes
            });
            stream.next_blocking();
            let left = waiting.join().expect("the pipe is read on");
            assert_eq!(left, length(most));
        });
    }

    #[test]
    fn with_a_limit_per_stream_the_pipe_never_waits_and_a_peer_over_it_is_refused() {
        let streams = IncomingStreams::new(UnreadLimit::PerStream(10));
        let mut read = data(&streams, 1, 10).expect("a new stream");
        let _unread = data(&streams, 2, 10).expect("a new stream");
        // Far more than the shared limit, on streams that keep to theirs.
        let shared = usize::try_from(MAX_BUFFERED_BYTES).expect("a size");
        streams.buffered.lock().bytes += length(shared);
        streams.wait_for_readers();
        read.next_blocking();
        assert!(data(&streams, 1, 10).is_none());
        assert_eq!(streams.data(2, part(1)).err(), Some(TooManyUnread));
    }

    #[test]
    fn the_bytes_of_a_cancelled_stream_do_not_count_against_the_peer() {
        let streams = IncomingStreams::new(UnreadLimit::PerStream(10));
        let cancelled = data(&streams, 1, 10);
        drop(cancelled);
        for _ in 0..3 {
            assert!(data(&streams, 1, 10).is_none());
        }
        assert_eq!(streams.buffered.lock().bytes, 0);
    }
}
