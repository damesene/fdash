//! The link of a plugin, whose calls run side by side: every wait is a future, so nothing holds up the thread.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use bytes::Bytes;
use fdash_application::ports::{IncomingStream, MessageTransport, OutgoingStream};
use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use fdash_contracts::{Json, JsonObject, PLUGIN_RPC_STREAM, RuntimeMethod};
use tokio::sync::{Mutex as Turn, oneshot};

use crate::messages::{Answer, GuestCall, Incoming, answer_text, failure, id_of, request_text};

type Reading = Arc<Turn<(Box<dyn IncomingStream>, Bytes)>>;
type Writing = Arc<Turn<Option<Box<dyn OutgoingStream>>>>;

#[derive(Debug, Default)]
struct State {
    last_request: u32,
    /// Requests to the core, each with the guest call it is for.
    asked: HashMap<u32, (Option<u32>, oneshot::Sender<Answer>)>,
    cancelled: HashSet<u32>,
    reading: HashMap<u32, Reading>,
    /// Streams a message named before they arrived.
    awaited: HashMap<u32, oneshot::Sender<Reading>>,
    writing: HashMap<u32, Writing>,
}

#[derive(Debug)]
pub(crate) struct Link {
    transport: Box<dyn MessageTransport>,
    state: Mutex<State>,
}

fn cancelled() -> Answer {
    Err(failure(ErrorCode::Cancelled, "Cancelled"))
}

fn stream_failure(error: impl ToString) -> PluginError {
    failure(ErrorCode::IoError, error.to_string())
}

impl Link {
    pub(crate) fn new(transport: Box<dyn MessageTransport>) -> Self {
        Self {
            transport,
            state: Mutex::default(),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Takes what the core sent; a call of the plugin comes back.
    pub(crate) fn receive(&self, message: &JsonObject) -> Option<GuestCall> {
        match Incoming::read(message)? {
            Incoming::Call(call) => return Some(call),
            Incoming::Cancel(call) => {
                let mut state = self.state();
                state.cancelled.insert(call);
                let ended = state.asked.extract_if(|_, (of, _)| *of == Some(call));
                for (_, (_, asked)) in ended.collect::<Vec<_>>() {
                    let _ = asked.send(cancelled());
                }
            }
            Incoming::Answer(id, answer) => {
                if let Some((_, asked)) = self.state().asked.remove(&id) {
                    let _ = asked.send(answer);
                }
            }
        }
        None
    }

    pub(crate) fn arrived(&self, stream: Box<dyn IncomingStream>) {
        let id = stream.id();
        let stream = Arc::new(Turn::new((stream, Bytes::new())));
        let mut state = self.state();
        if let Some(awaited) = state.awaited.remove(&id) {
            let _ = awaited.send(Arc::clone(&stream));
        }
        state.reading.insert(id, stream);
    }

    pub(crate) fn answer(&self, id: u32, answer: Answer) {
        self.state().cancelled.remove(&id);
        self.transport.send(answer_text(id, answer));
    }

    pub(crate) fn notify(&self, method: &str, params: &JsonObject) {
        self.transport.send(request_text(None, method, params));
    }

    /// Asks the core. The end of the guest call it is for ends the wait.
    pub(crate) async fn request(&self, method: &RuntimeMethod, params: &JsonObject) -> Answer {
        let call = id_of(params.get("call"));
        let answered = {
            let mut state = self.state();
            if call.is_some_and(|call| state.cancelled.contains(&call)) {
                return cancelled();
            }
            state.last_request = state.last_request.wrapping_add(1).max(1);
            let id = state.last_request;
            let (asked, answered) = oneshot::channel();
            state.asked.insert(id, (call, asked));
            if !self
                .transport
                .send(request_text(Some(id), method.name, params))
            {
                return Err(failure(ErrorCode::IoError, "The process link is closed"));
            }
            answered
        };
        answered.await.unwrap_or_else(|_| cancelled())
    }

    pub(crate) fn open_stream(&self, call: u32) -> u32 {
        let stream = self.transport.open_stream();
        let id = stream.id();
        let stream = Arc::new(Turn::new(Some(stream)));
        self.state().writing.insert(id, stream);
        let params = [("call", Json::from(call)), ("stream", Json::from(id))];
        self.notify(PLUGIN_RPC_STREAM, &params.into_iter().collect());
        id
    }

    /// Up to `limit` bytes; none at the end.
    pub(crate) async fn read(&self, id: u32, limit: usize) -> Result<Bytes, PluginError> {
        let (known, awaited) = {
            let mut state = self.state();
            match state.reading.get(&id) {
                Some(stream) => (Some(Arc::clone(stream)), None),
                None => {
                    let (awaited, arrival) = oneshot::channel();
                    state.awaited.insert(id, awaited);
                    (None, Some(arrival))
                }
            }
        };
        let stream = match (known, awaited) {
            (Some(stream), _) => stream,
            (None, Some(arrival)) => arrival
                .await
                .map_err(|_| stream_failure("The stream never came"))?,
            (None, None) => return Err(stream_failure("The stream never came")),
        };
        let mut stream = stream.lock().await;
        let (source, rest) = &mut *stream;
        if rest.is_empty() {
            match source.next().await {
                Some(Ok(chunk)) => *rest = chunk,
                Some(Err(error)) => {
                    self.cancel(id);
                    return Err(stream_failure(format!("The stream failed: {error}")));
                }
                None => {
                    self.cancel(id);
                    return Ok(Bytes::new());
                }
            }
        }
        Ok(rest.split_to(rest.len().min(limit.max(1))))
    }

    pub(crate) fn cancel(&self, id: u32) {
        self.state().reading.remove(&id);
    }

    fn writing(&self, id: u32) -> Result<Writing, PluginError> {
        let stream = self.state().writing.get(&id).map(Arc::clone);
        stream.ok_or_else(|| {
            let message = format!("No open outgoing stream {id}");
            failure(ErrorCode::InvalidInput, message)
        })
    }

    pub(crate) async fn write(&self, id: u32, data: Bytes) -> Result<(), PluginError> {
        let stream = self.writing(id)?;
        match &mut *stream.lock().await {
            Some(stream) => stream.write(data).await.map_err(stream_failure),
            None => Err(stream_failure("The stream has ended")),
        }
    }

    pub(crate) async fn finish(&self, id: u32) -> Result<(), PluginError> {
        let stream = self.writing(id)?;
        self.state().writing.remove(&id);
        let stream = stream.lock().await.take();
        match stream {
            Some(stream) => stream.end().await.map_err(stream_failure),
            None => Err(stream_failure("The stream has ended")),
        }
    }

    /// Dropped before its end, a stream fails for its reader.
    pub(crate) fn abort(&self, id: u32) {
        self.state().writing.remove(&id);
    }
}
