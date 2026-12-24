//! Counterpart of `IncomingStreams` in `packages/adapters-node/src/process/framed-transport.ts`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{IncomingStream, StreamError};
use fdash_contracts::{LINK_CREDIT_STEP_BYTES, LINK_WINDOW_BYTES};
use tokio::sync::mpsc;

use super::link_writer::LinkWriter;

type Part = Result<Bytes, StreamError>;

#[expect(
    clippy::cast_possible_truncation,
    reason = "a few MiB, on every platform"
)]
const WINDOW: usize = LINK_WINDOW_BYTES as usize;
#[expect(clippy::cast_possible_truncation, reason = "smaller than the window")]
const CREDIT_STEP: usize = LINK_CREDIT_STEP_BYTES as usize;

/// Most memory for what is unread of all streams of a link: a little less than 128 streams that nobody reads.
/// Credit limits each stream, but a plugin could open any number of them to fill the memory of the core.
const MAX_UNREAD: usize = 256 << 20;
/// What a part counts besides its bytes, for its place in the queue and its allocation.
const PART_COST: usize = 128;
/// What a stream counts until its end has come and its reader is gone, for its queue and its places in tables. So a
/// link has at most 131,072 streams at a time.
const STREAM_COST: usize = 2 << 10;

/// The peer sent more than this side keeps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TooMuch {
    /// More on a stream than its credit allows.
    OnStream,
    /// More of all streams together than [`MAX_UNREAD`].
    OnLink,
}

/// The streams a peer is sending, by id. Only the thread that reads the link adds to them.
#[derive(Debug)]
pub(super) struct IncomingStreams {
    open: Mutex<HashMap<u32, Open>>,
    /// The memory of all streams, also those that have ended.
    memory: Arc<AtomicUsize>,
    /// Tells the peer what its streams may send.
    writer: Arc<LinkWriter>,
}

#[derive(Debug, Clone)]
struct Open {
    parts: mpsc::UnboundedSender<Part>,
    account: Arc<Account>,
}

/// The bytes of one stream that the peer has no credit for, and their part of the memory of the link.
#[derive(Debug)]
struct Account {
    id: u32,
    count: Mutex<Count>,
    link_memory: Arc<AtomicUsize>,
    writer: Arc<LinkWriter>,
}

#[derive(Debug, Default)]
struct Count {
    unread: usize,
    /// Read, but the peer was not told yet.
    ungranted: usize,
    /// The peer sends nothing more.
    ended: bool,
}

impl Account {
    fn lock(&self) -> MutexGuard<'_, Count> {
        self.count.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn arrived(&self, bytes: usize) -> Result<(), TooMuch> {
        let memory = bytes + PART_COST;
        let others = self.link_memory.fetch_add(memory, Ordering::Relaxed);
        let mut count = self.lock();
        count.unread += bytes;
        if count.unread + count.ungranted > WINDOW {
            return Err(TooMuch::OnStream);
        }
        if others + memory > MAX_UNREAD {
            return Err(TooMuch::OnLink);
        }
        Ok(())
    }

    fn taken(&self, bytes: usize) {
        self.link_memory
            .fetch_sub(bytes + PART_COST, Ordering::Relaxed);
        let mut count = self.lock();
        count.unread = count.unread.saturating_sub(bytes);
        count.ungranted += bytes;
        if count.ungranted >= CREDIT_STEP && !count.ended {
            let granted = std::mem::take(&mut count.ungranted);
            self.writer.grant(self.id, granted);
        }
    }
}

impl Drop for Account {
    fn drop(&mut self) {
        self.link_memory.fetch_sub(STREAM_COST, Ordering::Relaxed);
    }
}

/// What the first frame of a stream makes: the stream for its reader.
type Opened = Option<Box<dyn IncomingStream>>;

impl IncomingStreams {
    pub(super) fn new(writer: Arc<LinkWriter>) -> Self {
        Self {
            open: Mutex::default(),
            memory: Arc::default(),
            writer,
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<u32, Open>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Bytes of a stream. Answers the stream when it is new.
    pub(super) fn data(&self, id: u32, bytes: Bytes) -> Result<Opened, TooMuch> {
        let count = bytes.len();
        let (open, stream) = self.stream(id)?;
        open.account.arrived(count)?;
        if open.parts.send(Ok(bytes)).is_err() {
            // Cancelled by its reader: the peer goes on, and what it sends is thrown away.
            open.account.taken(count);
        }
        Ok(stream)
    }

    /// The end of a stream. Answers the stream when it is new.
    pub(super) fn finish(&self, id: u32, error: Option<StreamError>) -> Result<Opened, TooMuch> {
        let (open, stream) = self.stream(id)?;
        open.account.lock().ended = true;
        if let Some(error) = error {
            // A reader that has cancelled does not care.
            let _cancelled = open.parts.send(Err(error));
        }
        self.lock().remove(&id);
        Ok(stream)
    }

    fn stream(&self, id: u32) -> Result<(Open, Opened), TooMuch> {
        let mut streams = self.lock();
        if let Some(open) = streams.get(&id) {
            return Ok((open.clone(), None));
        }
        let others = self.memory.fetch_add(STREAM_COST, Ordering::Relaxed);
        let (sender, parts) = mpsc::unbounded_channel();
        let account = Arc::new(Account {
            id,
            count: Mutex::default(),
            link_memory: Arc::clone(&self.memory),
            writer: Arc::clone(&self.writer),
        });
        if others + STREAM_COST > MAX_UNREAD {
            return Err(TooMuch::OnLink);
        }
        let open = Open {
            parts: sender,
            account: Arc::clone(&account),
        };
        streams.insert(id, open.clone());
        Ok((open, Some(Box::new(Stream { parts, account }))))
    }

    /// The link is gone: every open stream fails.
    pub(super) fn disconnect(&self) {
        for (_, open) in self.lock().drain() {
            open.account.lock().ended = true;
            let _cancelled = open.parts.send(Err(StreamError::Disconnected));
        }
    }
}

#[derive(Debug)]
struct Stream {
    parts: mpsc::UnboundedReceiver<Part>,
    account: Arc<Account>,
}

impl Stream {
    fn taken(&self, part: Option<Part>) -> Option<Part> {
        if let Some(Ok(bytes)) = &part {
            self.account.taken(bytes.len());
        }
        part
    }
}

#[async_trait]
impl IncomingStream for Stream {
    fn id(&self) -> u32 {
        self.account.id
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
    use fdash_contracts::{LinkFrameDecoder, LinkFrameEvent};

    use super::*;

    fn part(bytes: usize) -> Bytes {
        Bytes::from(vec![7; bytes])
    }

    fn streams() -> IncomingStreams {
        IncomingStreams::new(Arc::default())
    }

    fn data(streams: &IncomingStreams, id: u32, bytes: usize) -> Opened {
        streams.data(id, part(bytes)).expect("within the credit")
    }

    fn finish(streams: &IncomingStreams, id: u32, error: Option<StreamError>) -> Opened {
        streams.finish(id, error).expect("few streams")
    }

    /// The credit the peer was given: stream and bytes.
    fn granted(streams: &IncomingStreams) -> Vec<(u32, u32)> {
        let written = Mutex::new(Vec::new());
        streams.writer.close();
        streams.writer.write_until_closed(|header, _| {
            written.lock().expect("no panic").extend(header.to_vec());
            Ok(())
        });
        let bytes = written.into_inner().expect("no panic");
        let (mut rest, mut decoder) = (&bytes[..], LinkFrameDecoder::default());
        std::iter::from_fn(|| match decoder.next(&mut rest)? {
            LinkFrameEvent::Credit { stream, bytes } => Some((stream, bytes)),
            LinkFrameEvent::Close => None,
            other => panic!("no credit but {other:?}"),
        })
        .collect()
    }

    #[test]
    fn a_stream_ends_after_its_bytes() {
        let streams = streams();
        let mut stream = data(&streams, 1, 3).expect("a new stream");
        assert!(data(&streams, 1, 2).is_none());
        assert!(finish(&streams, 1, None).is_none());
        assert_eq!(stream.next_blocking(), Some(Ok(part(3))));
        assert_eq!(stream.next_blocking(), Some(Ok(part(2))));
        assert_eq!(stream.next_blocking(), None);
    }

    #[test]
    fn an_aborted_and_a_disconnected_stream_fail_after_their_bytes() {
        let streams = streams();
        let mut aborted = data(&streams, 1, 1).expect("a new stream");
        let mut open = data(&streams, 2, 1).expect("a new stream");
        finish(&streams, 1, Some(StreamError::Aborted));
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
    fn credit_follows_what_was_read() {
        let streams = streams();
        let mut stream = data(&streams, 1, CREDIT_STEP - 1).expect("a new stream");
        data(&streams, 1, 2);
        stream.next_blocking();
        assert_eq!(streams.writer.waiting_bytes(), 0);
        stream.next_blocking();
        data(&streams, 1, WINDOW);
        let step = u32::try_from(CREDIT_STEP + 1).expect("a size");
        assert_eq!(granted(&streams), [(1, step)]);
    }

    #[test]
    fn a_peer_over_its_credit_is_refused_and_other_streams_have_their_own() {
        let streams = streams();
        let _unread = data(&streams, 1, WINDOW);
        let mut read = data(&streams, 2, 10).expect("a new stream");
        read.next_blocking();
        // Read, but not granted yet.
        assert_eq!(streams.data(2, part(WINDOW)).err(), Some(TooMuch::OnStream));
        assert_eq!(streams.data(1, part(1)).err(), Some(TooMuch::OnStream));
    }

    #[test]
    fn many_streams_that_nobody_reads_are_refused_also_when_they_have_ended() {
        let streams = streams();
        let bytes = part(WINDOW);
        let each = WINDOW + PART_COST + STREAM_COST;
        let most = u32::try_from(MAX_UNREAD / each).expect("a number of streams");
        let mut unread = Vec::new();
        for id in 1..=most {
            unread.extend(streams.data(id, bytes.clone()).expect("within the limit"));
            finish(&streams, id, None);
        }
        let mut first = unread.swap_remove(0);
        first.next_blocking();
        drop((first, unread.pop()));
        for id in [most + 1, most + 2] {
            unread.extend(streams.data(id, bytes.clone()).expect("room again"));
        }
        let refused = streams.data(most + 3, bytes).err();
        assert_eq!(refused, Some(TooMuch::OnLink));
    }

    #[test]
    fn streams_without_a_byte_and_parts_of_one_count_too() {
        let streams = streams();
        let most = u32::try_from(MAX_UNREAD / STREAM_COST).expect("a number of streams");
        let mut unread: Vec<_> = (1..=most).map(|id| finish(&streams, id, None)).collect();
        assert_eq!(streams.finish(most + 1, None).err(), Some(TooMuch::OnLink));
        unread.clear();
        let _stream = data(&streams, 1, 1).expect("a new stream");
        let parts = (MAX_UNREAD - STREAM_COST) / (1 + PART_COST);
        for _ in 1..parts {
            data(&streams, 1, 1);
        }
        assert_eq!(streams.data(1, part(1)).err(), Some(TooMuch::OnLink));
    }

    #[test]
    fn nothing_counts_once_the_streams_are_gone() {
        let streams = streams();
        let read = data(&streams, 1, 3);
        drop(data(&streams, 2, 3));
        data(&streams, 2, 3);
        finish(&streams, 1, None);
        finish(&streams, 2, Some(StreamError::Aborted));
        assert_ne!(streams.memory.load(Ordering::Relaxed), 0);
        drop(read);
        assert_eq!(streams.memory.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn a_dropped_stream_gives_credit_for_its_bytes_and_is_not_offered_again() {
        let streams = streams();
        drop(data(&streams, 1, WINDOW));
        assert!(data(&streams, 1, WINDOW).is_none());
        let all = u32::try_from(WINDOW).expect("a size");
        assert_eq!(granted(&streams), [(1, all), (1, all)]);
    }

    #[test]
    fn a_stream_that_has_ended_needs_no_credit() {
        let streams = streams();
        let mut stream = data(&streams, 1, WINDOW).expect("a new stream");
        finish(&streams, 1, None);
        stream.next_blocking();
        assert_eq!(granted(&streams), []);
    }
}
