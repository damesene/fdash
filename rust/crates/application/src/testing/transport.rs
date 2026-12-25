//! The two ends of a process link in memory.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_json::Json;
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};

use super::recording::lock;
use crate::ports::{
    Held, IncomingStream, LinkClosed, LinkEvent, LinkEvents, MessageTransport, OutgoingStream,
    StreamError,
};

type Chunk = Result<Bytes, StreamError>;

/// One end of a link in memory. A message is parsed on its way, so a test fails when it sends something
/// that is not JSON.
#[derive(Debug)]
pub struct InMemoryTransport {
    link: Arc<Link>,
    /// The events of the other end.
    peer: usize,
    last_stream: AtomicU32,
}

/// What both ends share; empty once the link is closed.
#[derive(Debug)]
struct Link(Mutex<Option<OpenLink>>);

#[derive(Debug)]
struct OpenLink {
    ends: [UnboundedSender<LinkEvent>; 2],
    streams: Vec<UnboundedSender<Chunk>>,
}

/// Two linked transports with the events of each.
pub fn transport_pair() -> [(InMemoryTransport, LinkEvents); 2] {
    let (first, first_events) = mpsc::unbounded_channel();
    let (second, second_events) = mpsc::unbounded_channel();
    let ends = [first, second];
    let streams = Vec::new();
    let link = Arc::new(Link(Mutex::new(Some(OpenLink { ends, streams }))));
    let end = |peer, events| {
        let transport = InMemoryTransport {
            link: Arc::clone(&link),
            peer,
            last_stream: AtomicU32::default(),
        };
        (transport, events)
    };
    [end(1, first_events), end(0, second_events)]
}

impl Link {
    /// Hands an event to one end; false when the link is closed.
    fn deliver(&self, end: usize, event: LinkEvent) -> bool {
        let link = lock(&self.0);
        let sender = link.as_ref().and_then(|link| link.ends.get(end));
        sender.is_some_and(|sender| {
            // An end whose events were dropped misses them.
            drop(sender.send(event));
            true
        })
    }
}

impl MessageTransport for InMemoryTransport {
    fn send(&self, message: String) -> bool {
        let message = Json::parse(&message).expect("a message is JSON");
        self.link
            .deliver(self.peer, LinkEvent::Message(message, Held::default()))
    }

    fn wait_until_sent(&self) -> bool {
        lock(&self.link.0).is_some()
    }

    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        let id = self.last_stream.fetch_add(1, Ordering::SeqCst) + 1;
        let (chunks, received) = mpsc::unbounded_channel();
        let stream = Box::new(MemoryIncoming { id, received });
        if self.link.deliver(self.peer, LinkEvent::Stream(stream))
            && let Some(link) = lock(&self.link.0).as_mut()
        {
            link.streams.push(chunks.clone());
        }
        Box::new(MemoryOutgoing {
            id,
            chunks: Some(chunks),
            link: Arc::clone(&self.link),
        })
    }

    fn close(&self) {
        let Some(link) = lock(&self.link.0).take() else {
            return;
        };
        for stream in link.streams {
            drop(stream.send(Err(StreamError::Disconnected)));
        }
        for end in link.ends {
            drop(end.send(LinkEvent::Disconnected));
        }
    }
}

#[derive(Debug)]
struct MemoryOutgoing {
    id: u32,
    /// Taken when it ends.
    chunks: Option<UnboundedSender<Chunk>>,
    link: Arc<Link>,
}

impl MemoryOutgoing {
    fn check(&self) -> Result<(), LinkClosed> {
        lock(&self.link.0).as_ref().map(drop).ok_or(LinkClosed)
    }

    fn push(&self, chunk: Chunk) {
        if let Some(chunks) = &self.chunks {
            // The receiver may have dropped the stream.
            drop(chunks.send(chunk));
        }
    }
}

/// An empty chunk marks the end: a stream has other senders than the one that ends it.
const END: Chunk = Ok(Bytes::new());

#[async_trait]
impl OutgoingStream for MemoryOutgoing {
    fn id(&self) -> u32 {
        self.id
    }

    async fn write(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        self.write_blocking(chunk)
    }

    fn write_blocking(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        self.check()?;
        if !chunk.is_empty() {
            self.push(Ok(chunk));
        }
        Ok(())
    }

    async fn end(self: Box<Self>) -> Result<(), LinkClosed> {
        self.end_blocking()
    }

    fn end_blocking(mut self: Box<Self>) -> Result<(), LinkClosed> {
        self.check()?;
        self.push(END);
        self.chunks = None;
        Ok(())
    }

    fn fail(mut self: Box<Self>, reason: u8) {
        self.push(Err(StreamError::Failed(reason)));
        self.chunks = None;
    }
}

impl Drop for MemoryOutgoing {
    fn drop(&mut self) {
        self.push(Err(StreamError::Aborted));
    }
}

#[derive(Debug)]
struct MemoryIncoming {
    id: u32,
    received: UnboundedReceiver<Chunk>,
}

impl MemoryIncoming {
    fn take(&mut self, chunk: Option<Chunk>) -> Option<Chunk> {
        if !matches!(&chunk, Some(Ok(bytes)) if !bytes.is_empty()) {
            self.received.close();
            while self.received.try_recv().is_ok() {}
        }
        chunk.filter(|chunk| *chunk != END)
    }
}

#[async_trait]
impl IncomingStream for MemoryIncoming {
    fn id(&self) -> u32 {
        self.id
    }

    async fn next(&mut self) -> Option<Chunk> {
        let chunk = self.received.recv().await;
        self.take(chunk)
    }

    fn next_blocking(&mut self) -> Option<Chunk> {
        let chunk = self.received.blocking_recv();
        self.take(chunk)
    }
}
