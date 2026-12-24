//! Counterpart of the streams in `apps/desktop/src/shared/core-link`: the core's side of the desktop app's
//! link, whose byte streams have credit (`packages/contracts/src/ipc/desktop-link.ts`).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{
    IncomingStream, LinkClosed, MessageTransport, OutgoingStream, StreamError,
};
use fdash_contracts::{
    BYTE_FRAME_MAX_BYTES, DesktopLinkCoreMessage, DesktopLinkCoreMessageStreamCancel,
    DesktopLinkCoreMessageStreamCredit, LINK_STREAM_WINDOW_BYTES, Wire as _,
};
use tokio::sync::{Notify, oneshot};

/// Byte streams with credit over a link: a sender has at most [`LINK_STREAM_WINDOW_BYTES`] unread at the
/// receiver, so a stopped reader holds up its own stream only. The transport must be started with
/// [`super::UnreadLimit::PerStream`] of that size. Whoever reads the link's messages hands on those about
/// streams.
#[derive(Debug)]
pub struct CreditedLink {
    transport: Arc<dyn MessageTransport>,
    /// The streams this side is sending, by id.
    windows: Arc<Windows>,
}

impl CreditedLink {
    pub fn new(transport: Arc<dyn MessageTransport>) -> Self {
        Self {
            transport,
            windows: Arc::default(),
        }
    }

    /// Opens a stream to the peer. A write waits for credit; it fails when the peer cancels the stream, as
    /// on a closed link.
    pub fn open_stream(&self) -> Box<dyn OutgoingStream> {
        let stream = self.transport.open_stream();
        let window = Arc::new(Window::default());
        self.windows.lock().insert(stream.id(), Arc::clone(&window));
        Box::new(Outgoing {
            _registered: Registered {
                id: stream.id(),
                windows: Arc::clone(&self.windows),
            },
            stream,
            window,
        })
    }

    /// The reading side of a stream the peer opened: grants credit for what is read, and tells the peer when
    /// it is dropped before its end.
    pub fn receive(&self, stream: Box<dyn IncomingStream>) -> Box<dyn IncomingStream> {
        Box::new(Incoming {
            transport: Arc::clone(&self.transport),
            stream,
            ungranted: 0,
            ended: false,
        })
    }

    /// The peer has read `bytes` more of `stream`, which may have ended meanwhile.
    pub fn granted(&self, stream: u64, bytes: u64) {
        if let Some(window) = self.windows.get(stream) {
            window.change(|state| state.credit = state.credit.saturating_add(bytes));
        }
    }

    /// The peer reads no more of `stream`, which may have ended meanwhile.
    pub fn cancelled(&self, stream: u64) {
        if let Some(window) = self.windows.get(stream) {
            window.close();
        }
    }

    /// Waits until nobody reads the open `stream` any more, for a sender whose next bytes may take long.
    pub async fn unwanted(&self, stream: u32) {
        if let Some(window) = self.windows.get(stream.into()) {
            window.closed().await;
        }
    }

    /// The link is gone: nobody waits for credit any more, now or later.
    pub fn disconnected(&self) {
        self.transport.close();
        for window in self.windows.lock().values() {
            window.close();
        }
    }
}

#[derive(Debug, Default)]
struct Windows(Mutex<HashMap<u32, Arc<Window>>>);

impl Windows {
    fn lock(&self) -> MutexGuard<'_, HashMap<u32, Arc<Window>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn get(&self, stream: u64) -> Option<Arc<Window>> {
        let id = u32::try_from(stream).ok()?;
        self.lock().get(&id).cloned()
    }
}

/// Takes the stream out of the windows when it ends.
#[derive(Debug)]
struct Registered {
    id: u32,
    windows: Arc<Windows>,
}

impl Drop for Registered {
    fn drop(&mut self) {
        self.windows.lock().remove(&self.id);
    }
}

/// What a stream may still send.
#[derive(Debug, Default)]
struct Window {
    state: Mutex<WindowState>,
    closing: Notify,
}

#[derive(Debug)]
struct WindowState {
    credit: u64,
    closed: bool,
    /// The one write that waits.
    waiting: Option<oneshot::Sender<()>>,
}

impl Default for WindowState {
    fn default() -> Self {
        Self {
            credit: LINK_STREAM_WINDOW_BYTES,
            closed: false,
            waiting: None,
        }
    }
}

impl Window {
    fn lock(&self) -> MutexGuard<'_, WindowState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn close(&self) {
        self.change(|state| state.closed = true);
        self.closing.notify_waiters();
    }

    async fn closed(&self) {
        // It hears of a close from here on.
        let closing = self.closing.notified();
        if !self.lock().closed {
            closing.await;
        }
    }

    fn change(&self, change: impl FnOnce(&mut WindowState)) {
        let mut state = self.lock();
        change(&mut state);
        if let Some(waiting) = state.waiting.take() {
            // The write may have been given up.
            let _given_up = waiting.send(());
        }
    }

    /// Takes the credit for `bytes`, or answers what to wait for before asking again.
    fn take(&self, bytes: u64) -> Result<Option<oneshot::Receiver<()>>, LinkClosed> {
        let mut state = self.lock();
        if state.closed {
            return Err(LinkClosed);
        }
        if let Some(left) = state.credit.checked_sub(bytes) {
            state.credit = left;
            return Ok(None);
        }
        let (waiting, change) = oneshot::channel();
        state.waiting = Some(waiting);
        Ok(Some(change))
    }
}

#[derive(Debug)]
struct Outgoing {
    stream: Box<dyn OutgoingStream>,
    window: Arc<Window>,
    _registered: Registered,
}

/// The parts of a write, each at most one frame of this link long. A part never waits for ever: the
/// receiver keeps less than one frame of credit back.
fn parts(mut chunk: Bytes) -> impl Iterator<Item = (u64, Bytes)> {
    let most = usize::try_from(BYTE_FRAME_MAX_BYTES).unwrap_or(usize::MAX);
    std::iter::from_fn(move || {
        let part = chunk.split_to(chunk.len().min(most));
        (!part.is_empty()).then(|| (length(&part), part))
    })
}

fn length(bytes: &Bytes) -> u64 {
    u64::try_from(bytes.len()).unwrap_or(u64::MAX)
}

#[async_trait]
impl OutgoingStream for Outgoing {
    fn id(&self) -> u32 {
        self.stream.id()
    }

    async fn write(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        for (bytes, part) in parts(chunk) {
            while let Some(change) = self.window.take(bytes)? {
                change.await.map_err(|_| LinkClosed)?;
            }
            self.stream.write(part).await?;
        }
        Ok(())
    }

    fn write_blocking(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        for (bytes, part) in parts(chunk) {
            while let Some(change) = self.window.take(bytes)? {
                change.blocking_recv().map_err(|_| LinkClosed)?;
            }
            self.stream.write_blocking(part)?;
        }
        Ok(())
    }

    async fn end(self: Box<Self>) -> Result<(), LinkClosed> {
        self.stream.end().await
    }

    fn end_blocking(self: Box<Self>) -> Result<(), LinkClosed> {
        self.stream.end_blocking()
    }
}

#[derive(Debug)]
struct Incoming {
    transport: Arc<dyn MessageTransport>,
    stream: Box<dyn IncomingStream>,
    /// Read, but the peer was not told yet.
    ungranted: u64,
    ended: bool,
}

type Part = Result<Bytes, StreamError>;

impl Incoming {
    fn tell(&self, message: &DesktopLinkCoreMessage) {
        // On a closed link the stream has failed anyway.
        let _sent = self.transport.send(message.to_json_text());
    }

    fn taken(&mut self, part: Option<Part>) -> Option<Part> {
        let Some(Ok(bytes)) = &part else {
            self.ended = true;
            return part;
        };
        self.ungranted += length(bytes);
        if self.ungranted >= BYTE_FRAME_MAX_BYTES {
            let credit = DesktopLinkCoreMessageStreamCredit {
                stream: self.stream.id().into(),
                bytes: std::mem::take(&mut self.ungranted),
            };
            self.tell(&DesktopLinkCoreMessage::StreamCredit(credit));
        }
        part
    }
}

#[async_trait]
impl IncomingStream for Incoming {
    fn id(&self) -> u32 {
        self.stream.id()
    }

    async fn next(&mut self) -> Option<Part> {
        let part = self.stream.next().await;
        self.taken(part)
    }

    fn next_blocking(&mut self) -> Option<Part> {
        let part = self.stream.next_blocking();
        self.taken(part)
    }
}

impl Drop for Incoming {
    fn drop(&mut self) {
        if !self.ended {
            let stream = self.stream.id().into();
            let cancel = DesktopLinkCoreMessageStreamCancel { stream };
            self.tell(&DesktopLinkCoreMessage::StreamCancel(cancel));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use fdash_application::ports::{LinkEvent, LinkEvents};
    use fdash_application::testing::transport_pair;
    use tokio::time::timeout;

    use super::*;

    const WINDOW: usize = 1 << 20;
    const FRAME: usize = 256 * 1024;

    /// The core's link, with the app's end of the transport and its events.
    fn linked() -> (
        CreditedLink,
        LinkEvents,
        Arc<dyn MessageTransport>,
        LinkEvents,
    ) {
        let [(core, core_events), (app, app_events)] = transport_pair();
        (
            CreditedLink::new(Arc::new(core)),
            core_events,
            Arc::new(app),
            app_events,
        )
    }

    fn bytes(count: usize) -> Bytes {
        Bytes::from(vec![7; count])
    }

    fn stream(events: &mut LinkEvents) -> Box<dyn IncomingStream> {
        match events.try_recv() {
            Ok(LinkEvent::Stream(stream)) => stream,
            other => panic!("no stream but {other:?}"),
        }
    }

    fn messages(events: &mut LinkEvents) -> Vec<String> {
        std::iter::from_fn(|| events.try_recv().ok())
            .filter_map(|event| match event {
                LinkEvent::Message(message) => Some(message.to_text()),
                _ => None,
            })
            .collect()
    }

    /// Whether the write still waits. The clock is paused: it moves only when nothing else can go on.
    async fn waits(write: &mut (impl Future<Output = Result<(), LinkClosed>> + Unpin)) -> bool {
        timeout(Duration::from_secs(1), write).await.is_err()
    }

    #[tokio::test(start_paused = true)]
    async fn a_write_waits_for_credit_and_another_stream_does_not() {
        let (link, _core, _app, mut events) = linked();
        let mut slow = link.open_stream();
        let mut received = stream(&mut events);
        {
            let mut write = slow.write(bytes(WINDOW + 1));
            assert!(waits(&mut write).await);
            let mut other = link.open_stream();
            assert_eq!(other.write(bytes(WINDOW)).await, Ok(()));
            link.granted(1, 1);
            assert_eq!(write.await, Ok(()));
        }
        slow.end().await.expect("the link is open");
        let mut count = 0;
        while let Some(part) = received.next().await {
            count += part.expect("the stream goes on").len();
        }
        assert_eq!(count, WINDOW + 1);
        assert!(!link.windows.lock().contains_key(&1), "still registered");
    }

    #[test]
    fn a_blocking_write_goes_on_with_credit() {
        let (link, _core, _app, _events) = linked();
        let mut stream = link.open_stream();
        std::thread::scope(|scope| {
            let writing = scope.spawn(|| stream.write_blocking(bytes(3 * WINDOW)));
            link.granted(1, 2 * LINK_STREAM_WINDOW_BYTES);
            assert_eq!(writing.join().expect("no panic"), Ok(()));
        });
    }

    #[tokio::test(start_paused = true)]
    async fn a_cancelled_stream_and_a_lost_link_end_the_waiting() {
        let (link, _core, _app, mut events) = linked();
        let [mut cancelled, mut open] = [link.open_stream(), link.open_stream()];
        let mut received = stream(&mut events);
        let (mut first, mut second) = (
            cancelled.write(bytes(2 * WINDOW)),
            open.write(bytes(2 * WINDOW)),
        );
        assert!(waits(&mut first).await && waits(&mut second).await);
        let unwanted = [link.unwanted(1), link.unwanted(2)];
        let [mut of_first, mut of_second] = unwanted.map(Box::pin);
        let soon = Duration::from_secs(1);
        assert!(timeout(soon, &mut of_first).await.is_err());
        link.cancelled(1);
        of_first.await;
        link.unwanted(1).await;
        assert!(timeout(soon, &mut of_second).await.is_err());
        assert_eq!(first.await, Err(LinkClosed));
        assert!(waits(&mut second).await);
        link.disconnected();
        assert_eq!(second.await, Err(LinkClosed));
        of_second.await;
        assert_eq!(link.open_stream().write(bytes(1)).await, Err(LinkClosed));
        // The receiver hears that the cancelled stream has ended.
        drop(cancelled);
        let mut last = None;
        while let Some(part) = received.next().await {
            last = Some(part);
        }
        assert!(matches!(last, Some(Err(_))), "{last:?}");
    }

    #[tokio::test]
    async fn credit_follows_what_was_read_and_a_dropped_stream_is_cancelled() {
        let (link, mut events, app, mut told) = linked();
        let mut sending = app.open_stream();
        let mut reading = link.receive(stream(&mut events));
        sending.write(bytes(FRAME - 1)).await.expect("open");
        sending.write(bytes(2)).await.expect("open");
        assert_eq!(messages(&mut told), Vec::<String>::new());
        reading.next().await;
        assert_eq!(messages(&mut told), Vec::<String>::new());
        reading.next().await;
        let credit = r#"{"type":"stream.credit","stream":1,"bytes":262145}"#;
        assert_eq!(messages(&mut told), [credit]);
        drop(reading);
        let cancel = r#"{"type":"stream.cancel","stream":1}"#;
        assert_eq!(messages(&mut told), [cancel]);
    }

    #[tokio::test]
    async fn a_stream_read_to_its_end_is_not_cancelled() {
        let (link, mut events, app, mut told) = linked();
        app.open_stream().end().await.expect("open");
        let mut reading = link.receive(stream(&mut events));
        assert_eq!(reading.next().await, None);
        drop(reading);
        assert_eq!(messages(&mut told), Vec::<String>::new());
    }
}
