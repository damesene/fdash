//! Counterpart of `IncomingStreams` in `packages/adapters-node/src/process/stream-transport.ts`, as the
//! worker uses it.

use std::collections::HashMap;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

use fdash_application::ports::IncomingStream;

/// Binary streams of the supervisor, claimed by the ids its messages name. A stream and the claim for it
/// come in any order.
#[derive(Debug, Default)]
pub(super) struct StreamClaims {
    state: Mutex<State>,
    arrived: Condvar,
}

#[derive(Debug, Default)]
struct State {
    streams: HashMap<u64, Box<dyn IncomingStream>>,
    closed: bool,
}

impl StreamClaims {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn offer(&self, stream: Box<dyn IncomingStream>) {
        let mut state = self.lock();
        if !state.closed {
            state.streams.insert(stream.id().into(), stream);
            self.arrived.notify_all();
        }
    }

    /// Waits for the stream; `None` when it never arrives (the link is gone).
    pub(super) fn take(&self, id: u64) -> Option<Box<dyn IncomingStream>> {
        let missing = |state: &mut State| !state.closed && !state.streams.contains_key(&id);
        let mut state = self
            .arrived
            .wait_while(self.lock(), missing)
            .unwrap_or_else(PoisonError::into_inner);
        state.streams.remove(&id)
    }

    /// The link is gone: no further stream arrives. One that did can still be read.
    pub(super) fn close(&self) {
        self.lock().closed = true;
        self.arrived.notify_all();
    }
}
