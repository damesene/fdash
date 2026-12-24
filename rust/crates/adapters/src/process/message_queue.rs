//! No counterpart: Node counts what waits in its own streams.

use std::sync::atomic::{AtomicUsize, Ordering};

use tokio::sync::mpsc;

/// What the thread that writes messages does next.
#[derive(Debug)]
pub(super) enum MessageCommand {
    Send(String),
    /// The peer has to read everything that was sent before the channel ends.
    Finish,
    Close,
}

/// The messages of a link that wait to be written, in order.
#[derive(Debug)]
pub(super) struct MessageQueue {
    commands: mpsc::UnboundedSender<MessageCommand>,
    waiting: AtomicUsize,
}

impl MessageQueue {
    pub(super) fn new() -> (Self, mpsc::UnboundedReceiver<MessageCommand>) {
        let (commands, received) = mpsc::unbounded_channel();
        let waiting = AtomicUsize::new(0);
        (Self { commands, waiting }, received)
    }

    /// False when nobody writes any more.
    pub(super) fn send(&self, message: String) -> bool {
        self.waiting.fetch_add(message.len(), Ordering::Relaxed);
        self.commands.send(MessageCommand::Send(message)).is_ok()
    }

    /// Ends the channel behind everything that was sent. Only the first of these two counts.
    pub(super) fn finish(&self) {
        let _ended = self.commands.send(MessageCommand::Finish);
    }

    pub(super) fn close(&self) {
        let _ended = self.commands.send(MessageCommand::Close);
    }

    /// A message was written.
    pub(super) fn written(&self, message: &str) {
        self.waiting.fetch_sub(message.len(), Ordering::Relaxed);
    }

    pub(super) fn waiting_bytes(&self) -> usize {
        self.waiting.load(Ordering::Relaxed)
    }
}
