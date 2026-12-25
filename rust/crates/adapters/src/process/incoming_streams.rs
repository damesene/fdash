//! The byte streams that arrive on a link, with the credit of their sender and the memory they may take.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{Held, IncomingStream, StreamError};
use fdash_contracts::{LINK_CREDIT_STEP_BYTES, LINK_WINDOW_BYTES, LinkFrameEvent};
use tokio::sync::mpsc;

use super::link_memory::LinkMemory;
use super::link_writer::LinkWriter;

type Part = Result<(Bytes, Held), StreamError>;

#[expect(
    clippy::cast_possible_truncation,
    reason = "a few MiB, on every platform"
)]
const WINDOW: usize = LINK_WINDOW_BYTES as usize;
#[expect(clippy::cast_possible_truncation, reason = "smaller than the window")]
const CREDIT_STEP: usize = LINK_CREDIT_STEP_BYTES as usize;

/// What a part counts besides its bytes, for its place in the queue and its allocation.
const PART_COST: usize = 128;
/// What a stream counts until its end has come and its reader is gone, for its queue and its places in tables. So a
/// link has at most 131,072 streams at a time.
const STREAM_COST: usize = 2 << 10;

/// The room that the bytes or the end of a stream need, also when they begin it. Other frames need none here.
pub(super) fn room_for(event: &LinkFrameEvent<'_>) -> usize {
    match event {
        LinkFrameEvent::Data { bytes, .. } => bytes.len() + PART_COST + STREAM_COST,
        LinkFrameEvent::End { .. } | LinkFrameEvent::Abort { .. } => STREAM_COST,
        _ => 0,
    }
}

/// The peer sent more on a stream than its credit allows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct OverCredit;

/// The streams a peer is sending, by id. Only the thread that reads the link adds to them, once there is room
/// ([`room_for`]).
#[derive(Debug)]
pub(super) struct IncomingStreams {
    open: Mutex<HashMap<u32, Open>>,
    /// The memory of all streams, also those that have ended.
    memory: LinkMemory,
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
    link_memory: LinkMemory,
    writer: Arc<LinkWriter>,
    /// What the stream itself counts.
    _held: Held,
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

    fn arrived(&self, bytes: usize) -> Result<Held, OverCredit> {
        let mut count = self.lock();
        count.unread += bytes;
        if count.unread + count.ungranted > WINDOW {
            return Err(OverCredit);
        }
        Ok(self.link_memory.add(bytes + PART_COST))
    }

    fn taken(&self, bytes: usize) {
        let mut count = self.lock();
        count.unread = count.unread.saturating_sub(bytes);
        count.ungranted += bytes;
        if count.ungranted >= CREDIT_STEP && !count.ended {
            let granted = std::mem::take(&mut count.ungranted);
            self.writer.grant(self.id, granted);
        }
    }
}

/// What the first frame of a stream makes: the stream for its reader.
type Opened = Option<Box<dyn IncomingStream>>;

impl IncomingStreams {
    pub(super) fn new(writer: Arc<LinkWriter>, memory: LinkMemory) -> Self {
        Self {
            open: Mutex::default(),
            memory,
            writer,
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<u32, Open>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Bytes of a stream. Answers the stream when it is new.
    pub(super) fn data(&self, id: u32, bytes: Bytes) -> Result<Opened, OverCredit> {
        let count = bytes.len();
        let (open, stream) = self.stream(id);
        let held = open.account.arrived(count)?;
        if open.parts.send(Ok((bytes, held))).is_err() {
            // Cancelled by its reader: the peer goes on, and what it sends is thrown away.
            open.account.taken(count);
        }
        Ok(stream)
    }

    /// The end of a stream. Answers the stream when it is new.
    pub(super) fn finish(&self, id: u32, error: Option<StreamError>) -> Opened {
        let (open, stream) = self.stream(id);
        open.account.lock().ended = true;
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
        let account = Arc::new(Account {
            id,
            count: Mutex::default(),
            link_memory: self.memory.clone(),
            writer: Arc::clone(&self.writer),
            _held: self.memory.add(STREAM_COST),
        });
        let open = Open {
            parts: sender,
            account: Arc::clone(&account),
        };
        streams.insert(id, open.clone());
        (open, Some(Box::new(Stream { parts, account })))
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
    fn taken(&self, part: Part) -> Result<Bytes, StreamError> {
        let (bytes, _held) = part?;
        self.account.taken(bytes.len());
        Ok(bytes)
    }
}

#[async_trait]
impl IncomingStream for Stream {
    fn id(&self) -> u32 {
        self.account.id
    }

    async fn next(&mut self) -> Option<Result<Bytes, StreamError>> {
        let part = self.parts.recv().await?;
        Some(self.taken(part))
    }

    fn next_blocking(&mut self) -> Option<Result<Bytes, StreamError>> {
        let part = self.parts.blocking_recv()?;
        Some(self.taken(part))
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        self.parts.close();
        while let Ok(part) = self.parts.try_recv() {
            let _unread = self.taken(part);
        }
    }
}

#[cfg(test)]
mod tests {
    use fdash_contracts::LinkFrameDecoder;

    use super::*;
    use crate::process::link_memory::MAX_HELD;

    fn part(bytes: usize) -> Bytes {
        Bytes::from(vec![7; bytes])
    }

    fn streams() -> IncomingStreams {
        IncomingStreams::new(Arc::default(), LinkMemory::default())
    }

    fn data(streams: &IncomingStreams, id: u32, bytes: usize) -> Opened {
        streams.data(id, part(bytes)).expect("within the credit")
    }

    fn finish(streams: &IncomingStreams, id: u32, error: Option<StreamError>) -> Opened {
        streams.finish(id, error)
    }

    /// Whether a link that is not read for long takes the event.
    fn has_room(streams: &IncomingStreams, event: &LinkFrameEvent<'_>) -> bool {
        streams.memory.wait_for_room(room_for(event), |_| false)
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
        assert_eq!(streams.data(2, part(WINDOW)).err(), Some(OverCredit));
        assert_eq!(streams.data(1, part(1)).err(), Some(OverCredit));
    }

    #[test]
    fn many_streams_that_nobody_reads_are_refused_also_when_they_have_ended() {
        let streams = streams();
        let bytes = part(WINDOW);
        let full = |stream| LinkFrameEvent::Data {
            stream,
            bytes: &bytes,
        };
        let each = WINDOW + PART_COST + STREAM_COST;
        let most = u32::try_from(MAX_HELD / each).expect("a number of streams");
        let mut unread = Vec::new();
        for id in 1..=most {
            assert!(has_room(&streams, &full(id)), "{id}");
            unread.extend(data(&streams, id, WINDOW));
            finish(&streams, id, None);
        }
        let mut first = unread.swap_remove(0);
        first.next_blocking();
        drop((first, unread.pop()));
        for id in [most + 1, most + 2] {
            assert!(has_room(&streams, &full(id)), "room again");
            unread.extend(data(&streams, id, WINDOW));
        }
        assert!(!has_room(&streams, &full(most + 3)));
    }

    #[test]
    fn streams_without_a_byte_and_parts_of_one_count_too() {
        let streams = streams();
        let end = LinkFrameEvent::End { stream: 1 };
        let most = u32::try_from(MAX_HELD / STREAM_COST).expect("a number of streams");
        let last = finish(&streams, most, None);
        let mut unread: Vec<_> = (1..most).map(|id| finish(&streams, id, None)).collect();
        assert!(!has_room(&streams, &end));
        drop(last);
        assert!(has_room(&streams, &end));
        unread.clear();
        let _stream = data(&streams, 1, 1).expect("a new stream");
        let byte = LinkFrameEvent::Data {
            stream: 1,
            bytes: &[7],
        };
        // Each is taken as if it began a stream.
        let parts = (MAX_HELD - STREAM_COST) / (1 + PART_COST) - STREAM_COST / (1 + PART_COST);
        let mut taken = 1;
        while has_room(&streams, &byte) {
            data(&streams, 1, 1);
            taken += 1;
        }
        assert!((parts - 1..=parts).contains(&taken), "{taken} of {parts}");
    }

    /// What was asked for is what is added, so whoever has room stays within the limit.
    #[test]
    fn a_part_needs_as_much_room_as_it_takes() {
        let streams = streams();
        let before = streams.memory.bytes();
        let _stream = data(&streams, 1, 3);
        let bytes = &[7; 3];
        let event = LinkFrameEvent::Data { stream: 1, bytes };
        assert_eq!(streams.memory.bytes() - before, room_for(&event));
        let before = streams.memory.bytes();
        let _ended = finish(&streams, 2, None);
        let event = LinkFrameEvent::End { stream: 2 };
        assert_eq!(streams.memory.bytes() - before, room_for(&event));
    }

    #[test]
    fn nothing_counts_once_the_streams_are_gone() {
        let streams = streams();
        let read = data(&streams, 1, 3);
        drop(data(&streams, 2, 3));
        data(&streams, 2, 3);
        finish(&streams, 1, None);
        finish(&streams, 2, Some(StreamError::Aborted));
        assert_ne!(streams.memory.bytes(), 0);
        drop(read);
        assert_eq!(streams.memory.bytes(), 0);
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
