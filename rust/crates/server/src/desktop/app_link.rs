//! Counterpart of the windows and the streams in `apps/desktop/src/shared/core-link/core-link.ts`, at the
//! core's end of the link.

use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_adapters::process::CreditedLink;
use fdash_application::ports::{IncomingStream, MessageTransport, OutgoingStream};
use fdash_contracts::{
    DesktopLinkCoreMessage, DesktopLinkCoreMessageWindowMessage,
    DesktopLinkCoreMessageWindowStream, LINK_TEXT_MAX_LENGTH, Wire as _,
};
use fdash_json::WireText;
use tokio::runtime::Handle;
use tokio::sync::oneshot;

/// An app this far behind loses event connections, which begin again with a `resync`. One link serves every
/// window, so this is more than a connection of the HTTP server may have.
const MOST_WAITING_BYTES: usize = 8 * 1024 * 1024;

/// A stream the app announced; it comes with its first frame, which may be before or after.
pub(super) type Announced = oneshot::Receiver<Box<dyn IncomingStream>>;

/// The core's end of the link, shared by everything that answers the app.
#[derive(Debug)]
pub(super) struct AppLink {
    transport: Arc<dyn MessageTransport>,
    pub(super) streams: CreditedLink,
    arriving: Mutex<HashMap<u64, Arriving>>,
    /// The bytes of long texts on their way as streams.
    streaming: AtomicUsize,
    /// Events are published from threads outside of the runtime too.
    runtime: Handle,
}

#[derive(Debug)]
enum Arriving {
    /// Its first frame came before the message that names it.
    Came(Box<dyn IncomingStream>),
    Announced(oneshot::Sender<Box<dyn IncomingStream>>),
}

impl AppLink {
    pub(super) fn new(transport: Arc<dyn MessageTransport>, runtime: Handle) -> Self {
        Self {
            streams: CreditedLink::new(Arc::clone(&transport)),
            transport,
            arriving: Mutex::default(),
            streaming: AtomicUsize::new(0),
            runtime,
        }
    }

    pub(super) fn tell(&self, message: &DesktopLinkCoreMessage) {
        // An app that is gone is told by the link's own event.
        let _sent = self.transport.send(message.to_json_text());
    }

    /// Sends one text of a window's channel. Texts of a window arrive in the order of these calls.
    pub(super) fn say(self: &Arc<Self>, window_id: &WireText, text: String) {
        let window_id = window_id.clone();
        // Bytes are at least as many as the UTF-16 units of the limit.
        if u64::try_from(text.len()).is_ok_and(|length| length <= LINK_TEXT_MAX_LENGTH) {
            let text = text.into();
            self.tell(&DesktopLinkCoreMessage::WindowMessage(
                DesktopLinkCoreMessageWindowMessage { window_id, text },
            ));
            return;
        }
        let stream = self.streams.open_stream();
        self.tell(&DesktopLinkCoreMessage::WindowStream(
            DesktopLinkCoreMessageWindowStream {
                window_id,
                stream: stream.id().into(),
            },
        ));
        self.streaming.fetch_add(text.len(), Ordering::Relaxed);
        self.runtime.spawn(Arc::clone(self).write(stream, text));
    }

    async fn write(self: Arc<Self>, mut stream: Box<dyn OutgoingStream>, text: String) {
        let length = text.len();
        // It fails when the window has closed or the app is gone.
        if stream.write(text.into()).await.is_ok() {
            let _ended = stream.end().await;
        }
        self.streaming.fetch_sub(length, Ordering::Relaxed);
    }

    /// Whether the app takes messages much slower than they come.
    pub(super) fn is_behind(&self) -> bool {
        let streaming = self.streaming.load(Ordering::Relaxed);
        self.transport.waiting_bytes().saturating_add(streaming) > MOST_WAITING_BYTES
    }

    /// The first frame of a stream came.
    pub(super) fn arrived(&self, stream: Box<dyn IncomingStream>) {
        let stream = self.streams.receive(stream);
        match self.arriving().entry(stream.id().into()) {
            Entry::Occupied(entry) => {
                if let Arriving::Announced(waiting) = entry.remove() {
                    // Dropped, and so cancelled, when nobody wants it any more.
                    drop(waiting.send(stream));
                }
            }
            Entry::Vacant(entry) => {
                entry.insert(Arriving::Came(stream));
            }
        }
    }

    /// A message named the stream `id`.
    pub(super) fn announced(&self, id: u64) -> Announced {
        let (sender, receiver) = oneshot::channel();
        match self.arriving().entry(id) {
            Entry::Occupied(entry) => {
                if let Arriving::Came(stream) = entry.remove() {
                    drop(sender.send(stream));
                }
            }
            Entry::Vacant(entry) => {
                entry.insert(Arriving::Announced(sender));
            }
        }
        receiver
    }

    fn arriving(&self) -> MutexGuard<'_, HashMap<u64, Arriving>> {
        self.arriving.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
