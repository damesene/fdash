//! Counterpart of `registerEventSocket` in `apps/server/src/transport/ws/register-event-socket.ts`.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use axum::extract::FromRequestParts as _;
use axum::extract::ws::WebSocketUpgrade;
use axum::http::request::Parts;
use axum::response::Response;
use fdash_core_api::CoreApi;
use fdash_domain::UserIdentity;
use tokio::sync::watch;

use super::event_connection::EventConnection;

/// What the library reads of one message. After a longer one it reads nothing more, and the operating
/// system may then drop the close frame, so the limit of the protocol is checked by the connection.
const MAX_READ_BYTES: usize = 1024 * 1024;

/// `WS /api/v1/events` (brief 9, C4, ADR-0015): the WebSocket framing of the core API's event protocol.
#[derive(Debug)]
pub(crate) struct EventSockets {
    hello_timeout: Duration,
    ping_interval: Duration,
    /// Set when the server ends.
    stopped: watch::Receiver<bool>,
    /// Numbers connections for their mount holder ids.
    connections: AtomicU64,
}

impl EventSockets {
    pub(crate) fn new(
        hello_timeout: Duration,
        ping_interval: Duration,
        stopped: watch::Receiver<bool>,
    ) -> Self {
        Self {
            hello_timeout,
            ping_interval,
            stopped,
            connections: AtomicU64::new(0),
        }
    }

    /// Turns a request into an event connection of `caller`; nothing when it asks for no WebSocket.
    pub(crate) async fn upgrade(
        &self,
        api: CoreApi,
        caller: UserIdentity,
        mut request: Parts,
    ) -> Option<Response> {
        let upgrade = WebSocketUpgrade::from_request_parts(&mut request, &()).await;
        let number = self.connections.fetch_add(1, Ordering::Relaxed) + 1;
        let connection = EventConnection {
            api,
            caller,
            client_id: format!("ws-{number}"),
            hello_timeout: self.hello_timeout,
            ping_interval: self.ping_interval,
            stopped: self.stopped.clone(),
        };
        let upgrade = upgrade.ok()?;
        let upgraded = upgrade
            .max_message_size(MAX_READ_BYTES)
            .max_frame_size(MAX_READ_BYTES)
            .on_upgrade(|socket| connection.run(socket));
        Some(upgraded)
    }
}
