//! Counterpart of `#send` and `#close` in `apps/server/src/transport/ws/register-event-socket.ts`.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use axum::extract::ws::{CloseFrame, Message, Utf8Bytes};
use fdash_core_api::EventSink;
use futures_util::{Sink, SinkExt as _};
use tokio::sync::Notify;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

/// A client this far behind is disconnected; it reconnects and reloads its state.
const MAX_BUFFERED_BYTES: usize = 1024 * 1024;
/// WebSocket close codes (RFC 6455 and the IANA registry).
pub(super) const POLICY_VIOLATION: u16 = 1008;
pub(super) const MESSAGE_TOO_BIG: u16 = 1009;
const TRY_AGAIN_LATER: u16 = 1013;

/// The messages one connection still has to send. Publishers never wait for a slow client: what they
/// send is kept here, up to the limit.
#[derive(Debug)]
pub(super) struct Outbox {
    messages: UnboundedSender<Message>,
    /// The bytes of the messages the operating system has not taken yet.
    waiting: AtomicUsize,
    /// A close frame is the last message.
    is_closed: AtomicBool,
    pub(super) closed: Notify,
}

impl Outbox {
    pub(super) fn new() -> (Self, UnboundedReceiver<Message>) {
        let (messages, receiver) = unbounded_channel();
        let outbox = Self {
            messages,
            waiting: AtomicUsize::new(0),
            is_closed: AtomicBool::new(false),
            closed: Notify::new(),
        };
        (outbox, receiver)
    }

    pub(super) fn ping(&self) {
        // Without a receiver the connection has ended.
        drop(self.messages.send(Message::Ping(Vec::new().into())));
    }

    /// Ends the connection after what waits.
    pub(super) fn close_with(&self, frame: Option<CloseFrame>) {
        if !self.is_closed.swap(true, Ordering::Relaxed) {
            drop(self.messages.send(Message::Close(frame)));
            self.closed.notify_one();
        }
    }

    pub(super) fn close_because(&self, code: u16, reason: &'static str) {
        let reason = Utf8Bytes::from_static(reason);
        self.close_with(Some(CloseFrame { code, reason }));
    }

    /// Sends the messages one after another until the close frame or until the connection fails.
    pub(super) async fn deliver(
        &self,
        mut messages: UnboundedReceiver<Message>,
        mut socket: impl Sink<Message> + Unpin,
    ) {
        while let Some(message) = messages.recv().await {
            let length = match &message {
                Message::Text(text) => text.len(),
                _ => 0,
            };
            let is_last = matches!(message, Message::Close(_));
            if socket.send(message).await.is_err() || is_last {
                return;
            }
            self.waiting.fetch_sub(length, Ordering::Relaxed);
        }
    }
}

impl EventSink for Outbox {
    fn send(&self, message: String) {
        if self.is_closed.load(Ordering::Relaxed) {
            return;
        }
        if self.waiting.load(Ordering::Relaxed) > MAX_BUFFERED_BYTES {
            self.close_because(TRY_AGAIN_LATER, "Too far behind");
            return;
        }
        self.waiting.fetch_add(message.len(), Ordering::Relaxed);
        drop(self.messages.send(Message::Text(message.into())));
    }

    fn close(&self, reason: &'static str) {
        self.close_because(POLICY_VIOLATION, reason);
    }
}
