//! Counterpart of `IncomingQueue` in `packages/adapters-node/src/process/stream-transport.ts`.

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{IncomingStream, StreamError};
use fdash_contracts::MAX_BUFFERED_BYTES;
use tokio::sync::mpsc;

type Part = Result<Bytes, StreamError>;

/// The bytes that wait to be read, over all streams of a link.
#[derive(Debug, Default)]
struct Buffered {
    bytes: Mutex<Count>,
    fewer: Condvar,
}

#[derive(Debug, Default)]
struct Count {
    bytes: u64,
    /// The link is gone: nobody waits any more.
    ended: bool,
}

impl Buffered {
    fn lock(&self) -> MutexGuard<'_, Count> {
        self.bytes.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn remove(&self, bytes: usize) {
        let mut count = self.lock();
        count.bytes = count.bytes.saturating_sub(length(bytes));
        if count.bytes <= MAX_BUFFERED_BYTES / 2 {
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
    open: Mutex<HashMap<u32, mpsc::UnboundedSender<Part>>>,
    buffered: Arc<Buffered>,
}

impl IncomingStreams {
    fn lock(&self) -> MutexGuard<'_, HashMap<u32, mpsc::UnboundedSender<Part>>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Bytes of a stream. Answers the stream when it is new.
    pub(super) fn data(&self, id: u32, bytes: Bytes) -> Option<Box<dyn IncomingStream>> {
        let count = bytes.len();
        self.buffered.lock().bytes += length(count);
        let (sender, stream) = self.sender(id);
        if sender.send(Ok(bytes)).is_err() {
            // Cancelled by its reader.
            self.buffered.remove(count);
        }
        stream
    }

    /// The end of a stream. Answers the stream when it is new.
    pub(super) fn finish(
        &self,
        id: u32,
        error: Option<StreamError>,
    ) -> Option<Box<dyn IncomingStream>> {
        let (sender, stream) = self.sender(id);
        if let Some(error) = error {
            // A reader that has cancelled does not care.
            let _cancelled = sender.send(Err(error));
        }
        self.lock().remove(&id);
        stream
    }

    fn sender(&self, id: u32) -> (mpsc::UnboundedSender<Part>, Option<Box<dyn IncomingStream>>) {
        let mut open = self.lock();
        if let Some(sender) = open.get(&id) {
            return (sender.clone(), None);
        }
        let (sender, parts) = mpsc::unbounded_channel();
        open.insert(id, sender.clone());
        let stream = Stream {
            id,
            parts,
            buffered: Arc::clone(&self.buffered),
        };
        (sender, Some(Box::new(stream)))
    }

    /// Holds up the reader of the pipe while too many bytes wait, until half of them are read.
    pub(super) fn wait_for_readers(&self) {
        let count = self.buffered.lock();
        if count.bytes > MAX_BUFFERED_BYTES {
            let waiting = self.buffered.fewer.wait_while(count, |count| {
                count.bytes > MAX_BUFFERED_BYTES / 2 && !count.ended
            });
            drop(waiting);
        }
    }

    /// The link is gone: every open stream fails.
    pub(super) fn disconnect(&self) {
        for (_, sender) in self.lock().drain() {
            let _cancelled = sender.send(Err(StreamError::Disconnected));
        }
        self.buffered.lock().ended = true;
        self.buffered.fewer.notify_all();
    }
}

#[derive(Debug)]
struct Stream {
    id: u32,
    parts: mpsc::UnboundedReceiver<Part>,
    buffered: Arc<Buffered>,
}

impl Stream {
    fn taken(&self, part: Option<Part>) -> Option<Part> {
        if let Some(Ok(bytes)) = &part {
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

    #[test]
    fn a_stream_ends_after_its_bytes() {
        let streams = IncomingStreams::default();
        let mut stream = streams.data(1, part(3)).expect("a new stream");
        assert!(streams.data(1, part(2)).is_none());
        assert!(streams.finish(1, None).is_none());
        assert_eq!(stream.next_blocking(), Some(Ok(part(3))));
        assert_eq!(stream.next_blocking(), Some(Ok(part(2))));
        assert_eq!(stream.next_blocking(), None);
        assert_eq!(streams.buffered.lock().bytes, 0);
    }

    #[test]
    fn an_aborted_and_a_disconnected_stream_fail_after_their_bytes() {
        let streams = IncomingStreams::default();
        let mut aborted = streams.data(1, part(1)).expect("a new stream");
        let mut open = streams.data(2, part(1)).expect("a new stream");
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
        drop(streams.data(1, part(10)));
        assert!(streams.data(1, part(5)).is_none());
        assert_eq!(streams.buffered.lock().bytes, 0);
    }

    #[test]
    fn the_pipe_waits_while_too_much_is_unread() {
        let streams = IncomingStreams::default();
        let half = usize::try_from(MAX_BUFFERED_BYTES / 2).expect("a size");
        let mut stream = streams.data(1, part(half)).expect("a new stream");
        streams.data(1, part(half));
        streams.wait_for_readers();
        streams.data(1, part(1));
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
}
