//! Counterpart of `apps/plugin-host/src/plugin-bytes.ts`: the interface `bytes` of the WIT.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use bytes::Bytes;
use fdash_application::ports::{IncomingStream, MessageTransport, OutgoingStream};
use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use tokio::sync::{Mutex as Turn, oneshot};

use crate::peer::failure;

/// How many streams given up before they arrived are remembered. The ids are the plugin's word, and what they take
/// is outside its memory limit. A stream past this stays unread, which holds up nobody but its sender.
const MAX_UNWANTED: usize = 1_024;
/// How many streams a plugin may write at one time.
const MAX_WRITING: usize = 1_024;

/// A stream being read, and what of its last piece the plugin has not taken yet. Calls take turns.
type Reading = Arc<Turn<(Box<dyn IncomingStream>, Bytes)>>;
type Writing = Arc<Turn<Option<Box<dyn OutgoingStream>>>>;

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
        let stream = Arc::new(Turn::new((stream, Bytes::new())));
        if let Some(awaited) = state.awaited.remove(&id) {
            // The plugin may have given up the read.
            let _heard = awaited.send(Arc::clone(&stream));
        }
        state.reading.insert(id, stream);
    }

    /// Up to `limit` bytes, at least one; none at the end.
    pub(crate) async fn read(&self, id: u32, limit: usize) -> Result<Bytes, PluginError> {
        let stream = self.incoming(id).await?;
        let mut stream = stream.lock().await;
        let (source, rest) = &mut *stream;
        if rest.is_empty() {
            match source.next().await {
                Some(Ok(piece)) => *rest = piece,
                Some(Err(error)) => {
                    self.forget(id);
                    return Err(failed(&format!("The stream failed: {error}")));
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
        if state.reading.remove(&id).is_none() && state.unwanted.len() < MAX_UNWANTED {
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
        let stream = Arc::new(Turn::new(Some(stream)));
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
        let stream = self.outgoing(id)?;
        match &mut *stream.lock().await {
            Some(stream) => stream.write(data).await.map_err(|error| failed(&error)),
            None => Err(failed("The stream has ended")),
        }
    }

    pub(crate) async fn finish(&self, id: u32) -> Result<(), PluginError> {
        let stream = self.outgoing(id)?;
        self.state().writing.remove(&id);
        let stream = stream.lock().await.take();
        match stream {
            Some(stream) => stream.end().await.map_err(|error| failed(&error)),
            None => Err(failed("The stream has ended")),
        }
    }

    /// A stream dropped before its end fails for its reader.
    pub(crate) fn abort(&self, id: u32) {
        self.state().writing.remove(&id);
    }
}

#[cfg(test)]
mod tests {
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
