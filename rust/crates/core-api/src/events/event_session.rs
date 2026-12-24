//! Counterpart of `packages/core-api/src/events/event-session.ts`.

use std::any::Any;
use std::collections::HashSet;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_application::CoreEvent;
use fdash_contracts::{
    API_VERSION, Contract as _, VfsPathDto, Wire as _, WsClientMessage, WsServerMessage,
    WsServerMessageResync, WsServerMessageResyncPayload, WsServerMessageWelcome,
    WsServerMessageWelcomePayload,
};
use fdash_domain::{RootKey, UserId, VfsPath};
use fdash_json::Json;

use super::event_routing::route_event;
use crate::dispatch::{Context, messages};
use crate::wire::from_path_dto;

/// Gets every core event in the thread that publishes it, and must not wait.
pub type EventListener = Box<dyn Fn(&CoreEvent) + Send + Sync>;

/// Ends when it is dropped.
pub type EventSubscription = Box<dyn Any + Send + Sync>;

/// Where sessions get core events from: the in-process event bus in production.
pub trait EventSource: fmt::Debug + Send + Sync {
    fn subscribe(&self, listener: EventListener) -> EventSubscription;
}

/// The transport side of one client connection. Neither call may wait.
pub trait EventSink: fmt::Debug + Send + Sync {
    /// Sends one message, a text of JSON.
    fn send(&self, message: String);

    /// Ends the connection because the client broke the protocol.
    fn close(&self, reason: &'static str);
}

/// The event protocol of one client connection (brief 9, C4, ADR-0015), independent of its framing: the
/// client starts with `hello`; the session answers `welcome` and, when the client had state, `resync`
/// (there is no replay buffer in v1). Then core events follow, each only to the sessions allowed to see it
/// (`route_event`), numbered per session, so a client never sees a gap caused by another user's events.
/// Timers, keep-alive and back pressure stay with the transport. Dropping the session releases its mounts
/// and ends its events.
#[derive(Debug)]
pub struct EventSession {
    shared: Arc<Shared>,
}

struct Shared {
    api: Arc<Context>,
    viewer: UserId,
    /// Identifies the connection as a holder of mounts (`mounts.inUse`).
    client_id: String,
    sink: Arc<dyn EventSink>,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    seq: u64,
    /// The mounts this connection's tabs show.
    mounts_in_use: HashSet<RootKey>,
    subscription: Option<EventSubscription>,
    closed: bool,
}

impl EventSession {
    pub(crate) fn new(
        api: Arc<Context>,
        viewer: UserId,
        client_id: String,
        sink: Arc<dyn EventSink>,
    ) -> Self {
        let state = Mutex::default();
        Self {
            shared: Arc::new(Shared {
                api,
                viewer,
                client_id,
                sink,
                state,
            }),
        }
    }

    /// Whether the client has said `hello`; a transport closes a session that stays silent too long.
    pub fn started(&self) -> bool {
        self.shared.lock().subscription.is_some()
    }

    /// A message from the client; `None` for one that is not text.
    pub fn receive(&self, message: Option<&str>) {
        let json = message.and_then(|text| Json::parse(text).ok());
        let Some(message) = json.and_then(|json| WsClientMessage::parse(json).ok()) else {
            self.shared.close("Invalid message");
            return;
        };
        match (message, self.started()) {
            (WsClientMessage::Hello(_), true) => self.shared.close("hello was already sent"),
            (WsClientMessage::Hello(hello), false) => self.welcome(hello.last_seq.is_some()),
            (_, false) => self.shared.close("Expected hello"),
            (WsClientMessage::MountsInUse(message), true) => self.shared.use_mounts(&message.paths),
            // They take effect with file watching.
            (WsClientMessage::Watch(_) | WsClientMessage::Unwatch(_), true) => {}
        }
    }

    fn welcome(&self, had_state: bool) {
        let shared = &self.shared;
        let mut state = shared.lock();
        if state.closed {
            return;
        }
        let payload = WsServerMessageWelcomePayload {
            api_version: API_VERSION.into(),
            build: shared.api.version.as_str().into(),
            start_id: shared.api.start_id.as_str().into(),
            resumed: false,
        };
        let seq = state.seq;
        shared.send(&WsServerMessage::Welcome(WsServerMessageWelcome {
            seq,
            payload,
        }));
        if had_state {
            let payload = WsServerMessageResyncPayload {};
            shared.send(&WsServerMessage::Resync(WsServerMessageResync {
                seq,
                payload,
            }));
        }
        // Weak: the source of the events must not keep a session alive.
        let listener = Arc::downgrade(shared);
        let subscription = shared.api.events.subscribe(Box::new(move |event| {
            if let Some(shared) = listener.upgrade() {
                shared.forward(event);
            }
        }));
        state.subscription = Some(subscription);
    }
}

impl Drop for EventSession {
    fn drop(&mut self) {
        self.shared.dispose();
    }
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn forward(&self, event: &CoreEvent) {
        let mut state = self.lock();
        if state.closed {
            return;
        }
        let next = state.seq + 1;
        if let Some(message) = route_event(event, next, &self.viewer, &state.mounts_in_use) {
            // Counted even if it then fails its contract and is dropped: the client sees the gap and
            // reloads its state, instead of silently missing an event. Sent under the lock, so events
            // of several threads arrive in the order of their numbers.
            state.seq = next;
            self.send(&message);
        }
    }

    fn send(&self, message: &WsServerMessage) {
        if self.api.validate_responses {
            let json = message.to_json();
            let issues = WsServerMessage::SCHEMA.check(Some(&json));
            if !issues.is_empty() {
                let event = json.as_object().and_then(|message| message.get("type"));
                let event = event.cloned().unwrap_or_default();
                let fields = [("eventType", event), ("issues", messages(&issues))];
                let text = "WebSocket event does not match its contract";
                self.api.logger().error(text, fields);
                return;
            }
        }
        self.sink.send(message.to_json_text());
    }

    fn close(&self, reason: &'static str) {
        self.dispose();
        self.sink.close(reason);
    }

    /// The paths the client's tabs show: their mounts stay open while this connection lasts.
    fn use_mounts(&self, paths: &[VfsPathDto]) {
        let paths = paths.iter().filter_map(|path| from_path_dto(path).ok());
        let paths: Vec<VfsPath> = paths.filter(|path| path.mount().is_some()).collect();
        let mut state = self.lock();
        if !state.closed {
            state.mounts_in_use = paths.iter().map(|path| path.root_key().clone()).collect();
            self.api.mounts.set_client_mounts(&self.client_id, &paths);
        }
    }

    /// The connection ended: its mounts are released and its events stop.
    fn dispose(&self) {
        let mut state = self.lock();
        state.closed = true;
        if !state.mounts_in_use.is_empty() {
            state.mounts_in_use.clear();
            self.api.mounts.set_client_mounts(&self.client_id, &[]);
        }
        let subscription = state.subscription.take();
        // Unsubscribing may wait for a listener that waits for this lock.
        drop(state);
        drop(subscription);
    }
}

impl fmt::Debug for Shared {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("Shared");
        fields.field("client_id", &self.client_id);
        fields.finish_non_exhaustive()
    }
}
