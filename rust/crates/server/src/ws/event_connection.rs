//! Counterpart of `EventConnection` in `apps/server/src/transport/ws/register-event-socket.ts`.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket};
use fdash_core_api::{CoreApi, EventSession};
use fdash_domain::UserIdentity;
use futures_util::future::FusedFuture as _;
use futures_util::stream::SplitStream;
use futures_util::{FutureExt as _, StreamExt as _};
use tokio::sync::watch;
use tokio::time::{MissedTickBehavior, interval, sleep, timeout};

use super::outbox::{MESSAGE_TOO_BIG, Outbox, POLICY_VIOLATION};

/// How long a client has to answer a close frame, and to take what was sent before it.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(30);

const MAX_CLIENT_MESSAGE_BYTES: usize = 64 * 1024;

/// One client of the event protocol: this layer owns the hello timeout, the pings and the limit on how
/// far behind a client may fall, the [`EventSession`] everything else.
pub(super) struct EventConnection {
    pub(super) api: CoreApi,
    pub(super) caller: UserIdentity,
    /// Identifies the connection as a holder of mounts.
    pub(super) client_id: String,
    pub(super) hello_timeout: Duration,
    pub(super) ping_interval: Duration,
    pub(super) stopped: watch::Receiver<bool>,
}

impl EventConnection {
    /// Runs the connection to its end.
    pub(super) async fn run(self, socket: WebSocket) {
        let (sending, mut receiving) = socket.split();
        let (outbox, messages) = Outbox::new();
        let outbox = Arc::new(outbox);
        let delivery = outbox.deliver(messages, sending).fuse();
        let mut delivery = std::pin::pin!(delivery);
        let ended = {
            let conversation = self.converse(&mut receiving, &outbox).fuse();
            let mut conversation = std::pin::pin!(conversation);
            loop {
                tokio::select! {
                    ended = &mut conversation => break ended,
                    // The connection failed: the conversation notices when it reads.
                    () = &mut delivery => {}
                }
            }
        };
        if let Ended::Closing = ended {
            // The close frame follows what waits. Then the client answers with one of its own.
            let goodbye = async {
                if !delivery.is_terminated() {
                    delivery.await;
                }
                while let Some(Ok(_)) = receiving.next().await {}
            };
            // A client that does neither loses the connection.
            drop(timeout(CLOSE_TIMEOUT, goodbye).await);
        }
    }

    /// Talks with the client until one side ends the connection. The session and its events end with it.
    async fn converse(self, receiving: &mut SplitStream<WebSocket>, outbox: &Arc<Outbox>) -> Ended {
        let sink = Arc::<Outbox>::clone(outbox);
        let session = self.api.open_events(&self.caller, self.client_id, sink);
        let mut stopped = self.stopped;
        let mut hello = std::pin::pin!(sleep(self.hello_timeout).fuse());
        let mut pings = interval(self.ping_interval);
        pings.set_missed_tick_behavior(MissedTickBehavior::Delay);
        // The first tick is at once.
        pings.tick().await;
        let mut is_alive = true;
        loop {
            tokio::select! {
                // A close frame that waits goes out even when the client sends no more.
                biased;
                () = outbox.closed.notified() => return Ended::Closing,
                received = receiving.next() => match received {
                    Some(Ok(Message::Pong(_))) => is_alive = true,
                    Some(Ok(Message::Close(_))) | None => return Ended::Gone,
                    Some(Ok(message)) if length(&message) <= MAX_CLIENT_MESSAGE_BYTES => {
                        receive(&session, &message);
                    }
                    // Over a limit, or the connection failed and nothing is sent any more.
                    Some(_) => outbox.close_because(MESSAGE_TOO_BIG, ""),
                },
                () = &mut hello => {
                    if !session.started() {
                        outbox.close_because(POLICY_VIOLATION, "Expected hello");
                    }
                }
                _ = pings.tick() => {
                    if !is_alive {
                        return Ended::Gone;
                    }
                    is_alive = false;
                    outbox.ping();
                }
                _ = stopped.wait_for(|stopped| *stopped) => outbox.close_with(None),
            }
        }
    }
}

enum Ended {
    /// The client left, or does not answer any more.
    Gone,
    /// This side sent a close frame.
    Closing,
}

fn length(message: &Message) -> usize {
    match message {
        Message::Text(text) => text.len(),
        Message::Binary(bytes) => bytes.len(),
        Message::Ping(_) | Message::Pong(_) | Message::Close(_) => 0,
    }
}

fn receive(session: &EventSession, message: &Message) {
    match message {
        Message::Text(text) => session.receive(Some(text)),
        Message::Binary(_) => session.receive(None),
        Message::Ping(_) | Message::Pong(_) | Message::Close(_) => {}
    }
}
