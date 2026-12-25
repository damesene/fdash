//! The byte streams a plugin process opened, until the result that names them has come.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use fdash_application::ports::{Held, IncomingStream};
use tokio::sync::oneshot;
use tokio::time::timeout;

/// How long a stream named in a result may take to arrive before it counts as lost.
const ARRIVAL_TIMEOUT: Duration = Duration::from_secs(30);

type Stream = Box<dyn IncomingStream>;

/// Binary streams a plugin process opened toward the core (a `vfs.read` result, an operation's
/// output), claimed by the id a message names. Bytes and messages travel on different channels
/// (ADR-0014), so a stream may arrive before or after the message naming it. A stream nobody claims is
/// dropped when the call it was announced for ends (`$/stream`), so a plugin cannot pile up unread
/// streams. The ids it announces count as messages that wait, for as long as they are remembered.
#[derive(Debug, Default)]
pub(super) struct ClaimedStreams(Mutex<State>);

#[derive(Debug, Default)]
struct State {
    arrived: HashMap<u64, Stream>,
    waiting: HashMap<u64, oneshot::Sender<Stream>>,
    /// Streams to drop when they arrive.
    unwanted: HashMap<u64, Held>,
    /// By running call.
    announced: HashMap<u64, HashMap<u64, Held>>,
    is_closed: bool,
}

enum Claim {
    Arrived(Stream),
    Waiting(oneshot::Receiver<Stream>),
    /// The link is gone, or somebody else waits for it.
    Refused,
}

impl State {
    /// Now, or when it arrives.
    fn drop_stream(&mut self, id: u64, held: Held) {
        if self.arrived.remove(&id).is_none() {
            self.unwanted.insert(id, held);
        }
    }
}

impl ClaimedStreams {
    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A call began, for which the plugin may open streams until [`Self::call_ended`].
    pub(super) fn call_started(&self, call: u64) {
        self.state().announced.insert(call, HashMap::new());
    }

    /// The plugin announced `stream` for its call `call`.
    pub(super) fn announced(&self, call: u64, stream: u64, held: Held) {
        let mut state = self.state();
        if state.waiting.contains_key(&stream) {
            return;
        }
        match state.announced.get_mut(&call) {
            Some(streams) => drop(streams.insert(stream, held)),
            // Given up in the meantime.
            None => state.drop_stream(stream, held),
        }
    }

    pub(super) fn arrive(&self, stream: Stream) {
        let id = u64::from(stream.id());
        let mut state = self.state();
        if state.is_closed || state.unwanted.remove(&id).is_some() {
            return;
        }
        match state.waiting.remove(&id) {
            // A claimer that has gone away drops it.
            Some(claimer) => drop(claimer.send(stream)),
            None => drop(state.arrived.insert(id, stream)),
        }
    }

    /// The stream with this id, once it arrived; `None` when it never comes (link gone, too late). It is
    /// claimed at once, not only when the answer is waited for.
    pub(super) fn take(&self, id: u64) -> impl Future<Output = Option<Stream>> + Send + use<'_> {
        let claim = self.claim(id);
        async move {
            match claim {
                Claim::Arrived(stream) => Some(stream),
                Claim::Waiting(arrival) => self.arrival(id, arrival).await,
                Claim::Refused => None,
            }
        }
    }

    fn claim(&self, id: u64) -> Claim {
        let mut state = self.state();
        for streams in state.announced.values_mut() {
            streams.remove(&id);
        }
        if let Some(stream) = state.arrived.remove(&id) {
            return Claim::Arrived(stream);
        }
        if state.is_closed || state.waiting.contains_key(&id) {
            return Claim::Refused;
        }
        let (claimer, arrival) = oneshot::channel();
        state.waiting.insert(id, claimer);
        Claim::Waiting(arrival)
    }

    async fn arrival(&self, id: u64, arrival: oneshot::Receiver<Stream>) -> Option<Stream> {
        if let Ok(arrived) = timeout(ARRIVAL_TIMEOUT, arrival).await {
            return arrived.ok();
        }
        let mut state = self.state();
        state.waiting.remove(&id);
        state.unwanted.insert(id, Held::default());
        None
    }

    /// The call ended: streams announced for it and not taken are dropped, now or when they arrive.
    pub(super) fn call_ended(&self, call: u64) {
        let mut state = self.state();
        for (id, held) in state.announced.remove(&call).unwrap_or_default() {
            state.drop_stream(id, held);
        }
    }

    /// The link is gone: nothing more arrives.
    pub(super) fn close(&self) {
        *self.state() = State {
            is_closed: true,
            ..State::default()
        };
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use fdash_application::ports::{LinkEvent, MessageTransport as _};
    use fdash_application::testing::transport_pair;

    use super::*;

    /// The streams that one end of a link opens, as they arrive at the other.
    fn arriving(count: usize) -> Vec<Stream> {
        let [(from, _), (_, mut to)] = transport_pair();
        for _ in 0..count {
            drop(from.open_stream());
        }
        let events = std::iter::from_fn(|| to.try_recv().ok());
        let streams = events.filter_map(|event| match event {
            LinkEvent::Stream(stream) => Some(stream),
            _ => None,
        });
        streams.collect()
    }

    fn taken(stream: Option<Stream>) -> Option<u32> {
        stream.map(|stream| stream.id())
    }

    #[tokio::test(start_paused = true)]
    async fn a_stream_is_claimed_before_or_after_it_arrives() {
        let streams = ClaimedStreams::default();
        let [first, second] = arriving(2).try_into().unwrap();
        streams.arrive(first);
        assert_eq!(taken(streams.take(1).await), Some(1));
        let (second, ()) = tokio::join!(streams.take(2), async { streams.arrive(second) });
        assert_eq!(taken(second), Some(2));
    }

    #[tokio::test(start_paused = true)]
    async fn a_stream_that_does_not_come_in_time_is_dropped_later() {
        let streams = ClaimedStreams::default();
        assert_eq!(taken(streams.take(1).await), None);
        for stream in arriving(1) {
            streams.arrive(stream);
        }
        assert!(streams.state().arrived.is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn streams_nobody_took_go_with_their_call() {
        let streams = ClaimedStreams::default();
        let [first, second, third] = arriving(3).try_into().unwrap();
        streams.call_started(7);
        for id in 1..=3 {
            streams.announced(7, id, Held::default());
        }
        streams.arrive(first);
        streams.arrive(second);
        assert_eq!(taken(streams.take(1).await), Some(1));
        streams.call_ended(7);
        streams.arrive(third);
        assert!(streams.state().arrived.is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_claimed_stream_stays_when_its_call_ends() {
        let streams = ClaimedStreams::default();
        let [stream] = arriving(1).try_into().unwrap();
        streams.call_started(7);
        streams.announced(7, 1, Held::default());
        let claimed = streams.take(1);
        streams.call_ended(7);
        streams.arrive(stream);
        assert_eq!(taken(claimed.await), Some(1));
    }

    #[test]
    fn an_announced_stream_counts_until_it_is_dropped() {
        let streams = ClaimedStreams::default();
        let memory = Arc::<AtomicUsize>::default();
        streams.call_started(7);
        // Call 8 was given up before.
        for (call, stream) in [(7, 1), (7, 1), (7, 2), (8, 3)] {
            streams.announced(call, stream, Held::new(&memory, 1));
        }
        assert_eq!(memory.load(Ordering::Relaxed), 3);
        streams.call_ended(7);
        assert_eq!(memory.load(Ordering::Relaxed), 3);
        for stream in arriving(3) {
            streams.arrive(stream);
        }
        assert!(streams.state().arrived.is_empty());
        assert_eq!(memory.load(Ordering::Relaxed), 0);
    }

    #[tokio::test(start_paused = true)]
    async fn a_closed_link_ends_the_waiting() {
        let streams = ClaimedStreams::default();
        let (stream, ()) = tokio::join!(streams.take(1), async { streams.close() });
        assert_eq!(taken(stream), None);
        assert_eq!(taken(streams.take(1).await), None);
    }
}
