//! The interface `bytes` of the WIT: the byte streams a plugin reads and writes.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use bytes::Bytes;
use fdash_application::ports::{IncomingStream, MessageTransport, OutgoingStream, StreamError};
use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use tokio::sync::{Mutex as Turn, Semaphore, oneshot};

use crate::peer::failure;

/// How many streams given up before they arrived are remembered. The ids are the plugin's word, and what they take
/// is outside its memory limit. A stream past this stays unread, which holds up nobody but its sender.
const MAX_UNWANTED: usize = 1_024;
/// How many streams a plugin may write at one time.
const MAX_WRITING: usize = 1_024;

/// A stream being read, and what of its last piece the plugin has not taken yet. Calls take turns.
type Reading = Arc<InUse<(Box<dyn IncomingStream>, Bytes)>>;
type Writing = Arc<InUse<Option<Box<dyn OutgoingStream>>>>;

/// A stream that can be given up while a call waits for it.
#[derive(Debug)]
struct InUse<T> {
    stream: Turn<T>,
    /// Closed when it was; it has no permits.
    given_up: Semaphore,
}

impl<T> InUse<T> {
    fn new(stream: T) -> Arc<Self> {
        let (stream, given_up) = (Turn::new(stream), Semaphore::new(0));
        Arc::new(Self { stream, given_up })
    }

    /// Ends the calls that wait and those to come; the last of them drops the stream.
    fn give_up(&self) {
        self.given_up.close();
    }

    async fn unless_given_up<R>(
        &self,
        work: impl Future<Output = Result<R, PluginError>>,
    ) -> Result<R, PluginError> {
        tokio::select! {
            biased;
            _closed = self.given_up.acquire() => Err(failed("The stream was given up")),
            done = work => done,
        }
    }
}

#[derive(Debug, Default)]
struct State {
    reading: HashMap<u32, Reading>,
    /// Reads of streams that a message named before they arrived.
    awaited: HashMap<u32, oneshot::Sender<Reading>>,
    /// Streams the plugin gave up before they arrived.
    unwanted: HashSet<u32>,
    writing: HashMap<u32, Writing>,
}

/// The binary streams of a plugin (`@local` in the WIT): bytes never travel in a message (ADR-0014).
#[derive(Debug)]
pub(crate) struct Streams {
    link: Arc<dyn MessageTransport>,
    state: Mutex<State>,
}

fn failed(error: &(impl ToString + ?Sized)) -> PluginError {
    failure(ErrorCode::IoError, error.to_string())
}

impl Streams {
    pub(crate) fn new(link: Arc<dyn MessageTransport>) -> Self {
        Self {
            link,
            state: Mutex::default(),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn arrived(&self, stream: Box<dyn IncomingStream>) {
        let id = stream.id();
        let mut state = self.state();
        if state.unwanted.remove(&id) {
            return;
        }
        let stream = InUse::new((stream, Bytes::new()));
        if let Some(awaited) = state.awaited.remove(&id) {
            // The plugin may have given up the read.
            let _heard = awaited.send(Arc::clone(&stream));
        }
        state.reading.insert(id, stream);
    }

    /// Up to `limit` bytes, at least one; none at the end.
    pub(crate) async fn read(&self, id: u32, limit: usize) -> Result<Bytes, PluginError> {
        let reading = self.incoming(id).await?;
        reading
            .unless_given_up(self.next_of(id, &reading, limit))
            .await
    }

    async fn next_of(
        &self,
        id: u32,
        reading: &InUse<(Box<dyn IncomingStream>, Bytes)>,
        limit: usize,
    ) -> Result<Bytes, PluginError> {
        let mut stream = reading.stream.lock().await;
        let (source, rest) = &mut *stream;
        if rest.is_empty() {
            match source.next().await {
                Some(Ok(piece)) => *rest = piece,
                Some(Err(error)) => {
                    self.forget(id);
                    let code = match error {
                        StreamError::Failed(reason) => ErrorCode::of_stream_reason(reason),
                        _ => None,
                    };
                    let message = format!("The stream failed: {error}");
                    return Err(failure(code.unwrap_or(ErrorCode::IoError), message));
                }
                None => {
                    self.forget(id);
                    return Ok(Bytes::new());
                }
            }
        }
        Ok(rest.split_to(rest.len().min(limit.max(1))))
    }

    /// The stream, once it has arrived.
    async fn incoming(&self, id: u32) -> Result<Reading, PluginError> {
        let arrival = {
            let mut state = self.state();
            if let Some(stream) = state.reading.get(&id) {
                return Ok(Arc::clone(stream));
            }
            if state.awaited.get(&id).is_some_and(|read| !read.is_closed()) {
                let message = format!("Stream {id} is already being read");
                return Err(failure(ErrorCode::InvalidInput, message));
            }
            let (awaited, arrival) = oneshot::channel();
            state.awaited.insert(id, awaited);
            arrival
        };
        arrival.await.map_err(|_| failed("The stream never came"))
    }

    fn forget(&self, id: u32) {
        self.state().reading.remove(&id);
    }

    /// Gives a stream up. One that has not arrived yet is dropped when it does, so that the core stops sending.
    pub(crate) fn cancel(&self, id: u32) {
        let mut state = self.state();
        state.awaited.remove(&id);
        if let Some(stream) = state.reading.remove(&id) {
            stream.give_up();
        } else if state.unwanted.len() < MAX_UNWANTED {
            state.unwanted.insert(id);
        }
    }

    pub(crate) fn open(&self) -> Result<u32, PluginError> {
        let mut state = self.state();
        if state.writing.len() >= MAX_WRITING {
            let message = format!("More than {MAX_WRITING} outgoing streams are open");
            return Err(failure(ErrorCode::InvalidInput, message));
        }
        let stream = self.link.open_stream();
        let id = stream.id();
        let stream = InUse::new(Some(stream));
        state.writing.insert(id, stream);
        Ok(id)
    }

    fn outgoing(&self, id: u32) -> Result<Writing, PluginError> {
        let stream = self.state().writing.get(&id).map(Arc::clone);
        stream.ok_or_else(|| {
            let message = format!("No open outgoing stream {id}");
            failure(ErrorCode::InvalidInput, message)
        })
    }

    pub(crate) async fn write(&self, id: u32, data: Bytes) -> Result<(), PluginError> {
        let writing = self.outgoing(id)?;
        let write = async {
            match &mut *writing.stream.lock().await {
                Some(stream) => stream.write(data).await.map_err(|error| failed(&error)),
                None => Err(failed("The stream has ended")),
            }
        };
        writing.unless_given_up(write).await
    }

    pub(crate) async fn finish(&self, id: u32) -> Result<(), PluginError> {
        let writing = self.outgoing(id)?;
        let end = async {
            match writing.stream.lock().await.take() {
                Some(stream) => stream.end().await.map_err(|error| failed(&error)),
                None => Err(failed("The stream has ended")),
            }
        };
        let ended = writing.unless_given_up(end).await;
        self.state().writing.remove(&id);
        ended
    }

    /// A stream dropped before its end fails for its reader.
    pub(crate) fn abort(&self, id: u32) {
        if let Some(stream) = self.state().writing.remove(&id) {
            stream.give_up();
        }
    }
}

#[cfg(test)]
mod tests {
    use std::future::pending;

    use fdash_application::ports::LinkEvent;
    use fdash_application::testing::transport_pair;
    use futures_util::FutureExt as _;

    use super::*;

    #[tokio::test]
    async fn a_stream_given_up_before_it_arrives_is_dropped_then() {
        let [(core, _), (plugin, mut arriving)] = transport_pair();
        let streams = Streams::new(Arc::new(plugin));
        let mut unwanted = core.open_stream();
        let mut wanted = core.open_stream();
        streams.cancel(unwanted.id());
        while let Ok(event) = arriving.try_recv() {
            if let LinkEvent::Stream(stream) = event {
                streams.arrived(stream);
            }
        }
        assert_eq!(streams.state().reading.len(), 1);
        assert!(streams.state().unwanted.is_empty());
        unwanted.write(Bytes::from("lost")).await.ok();
        wanted.write(Bytes::from("kept")).await.unwrap();
        assert_eq!(streams.read(wanted.id(), 3).await.unwrap(), "kep");
        assert_eq!(streams.read(wanted.id(), 3).await.unwrap(), "t");
    }

    #[tokio::test]
    async fn a_stream_given_up_ends_the_call_that_waits_for_it() {
        let [(core, _), (plugin, mut arriving)] = transport_pair();
        let streams = Streams::new(Arc::new(plugin));
        let incoming = core.open_stream();
        let Ok(LinkEvent::Stream(arrived)) = arriving.try_recv() else {
            panic!("no stream");
        };
        streams.arrived(arrived);
        let mut read = Box::pin(streams.read(incoming.id(), 1));
        assert!((&mut read).now_or_never().is_none());
        streams.cancel(incoming.id());
        let given_up = read.now_or_never().expect("it ends").unwrap_err();
        assert_eq!(given_up.code, ErrorCode::IoError);

        // A write waits in the same way.
        let stream = InUse::new(());
        let mut wait = Box::pin(stream.unless_given_up(pending::<Result<(), _>>()));
        assert!((&mut wait).now_or_never().is_none());
        stream.give_up();
        assert!(wait.now_or_never().expect("it ends").is_err());
        let late = stream.unless_given_up(pending::<Result<(), _>>());
        assert!(late.now_or_never().expect("it ends").is_err());
    }

    #[tokio::test]
    async fn streams_whose_reader_left_end_as_others_do() {
        let [(_core, mut arriving), (plugin, _)] = transport_pair();
        let streams = Streams::new(Arc::new(plugin));
        for _ in 0..=MAX_WRITING {
            let id = streams.open().unwrap();
            let Ok(LinkEvent::Stream(unread)) = arriving.try_recv() else {
                panic!("no stream");
            };
            drop(unread);
            // What nobody reads is thrown away, so the plugin hears nothing of it.
            streams.write(id, Bytes::from("lost")).await.unwrap();
            streams.finish(id).await.unwrap();
        }
        let id = streams.open().unwrap();
        let Ok(LinkEvent::Stream(mut read)) = arriving.try_recv() else {
            panic!("no stream");
        };
        streams.write(id, Bytes::from("kept")).await.unwrap();
        streams.finish(id).await.unwrap();
        assert_eq!(read.next().await.unwrap().unwrap(), "kept");
        assert!(read.next().await.is_none());
        assert!(streams.state().writing.is_empty());
    }

    #[test]
    fn ids_that_never_arrive_take_little() {
        let [_, (plugin, _)] = transport_pair();
        let streams = Streams::new(Arc::new(plugin));
        for id in 0..10_000 {
            streams.cancel(id);
        }
        assert_eq!(streams.state().unwanted.len(), MAX_UNWANTED);
    }

    #[tokio::test]
    async fn one_read_waits_for_a_stream() {
        let [_, (plugin, _)] = transport_pair();
        let streams = Streams::new(Arc::new(plugin));
        let mut first = Box::pin(streams.read(5, 1));
        assert!((&mut first).now_or_never().is_none());
        let second = streams.read(5, 1).await.unwrap_err();
        assert_eq!(second.code, ErrorCode::InvalidInput);
        streams.cancel(5);
        assert_eq!(first.await.unwrap_err().code, ErrorCode::IoError);
    }
}
