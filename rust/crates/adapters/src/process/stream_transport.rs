//! One side of a link between two processes: messages and byte streams over two pipes.
//!
//! The pipes of a link block, so each has a thread of its own: one reads, one writes. The same code
//! serves the server and the worker, whose job threads wait blocking. Only what is named after waiting waits
//! in the caller's thread.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use std::{fmt, io, thread};

use fdash_application::ports::{ExitStatus, LinkEvent, LinkEvents, OutgoingStream, StreamError};
use fdash_contracts::{LINK_WINDOW_BYTES, LinkFrameDecoder, LinkFrameEvent, next_stream_id};
use fdash_json::Json;
use fdash_os::process::{LinkEnds, PipeEnd};
use tokio::sync::mpsc;

use super::incoming_streams::{IncomingStreams, OverCredit, room_for};
use super::link_memory::{LinkMemory, message_cost, message_memory};
use super::link_reader::{Chunk, LinkReader};
use super::link_writer::{LinkWriter, is_too_long};
use super::outgoing_stream::Outgoing;
use super::stream_window::Windows;

/// How long the link of a process that has ended may take to end (see [`StreamTransport::peer_exited`]).
const DRAIN_TIMEOUT: Duration = Duration::from_secs(5);
/// A payload up to this length leaves in one write with its header.
const JOINED_BYTES: usize = 64 * 1024;
/// The stacks of the threads. The one that reads parses messages, nested up to a limit.
const STACK_BYTES: usize = 1 << 20;

#[derive(Default)]
struct State {
    /// The link is gone, and its user was told.
    disconnected: bool,
    /// The thread that writes has ended, so everything sent is with the peer or lost.
    written: bool,
    /// The process at the other end has ended, so what is still on the way is taken without room: what the pipe holds,
    /// with at most one message put together before, which can count up to the whole limit again. A process that
    /// inherited the link could go on for [`DRAIN_TIMEOUT`].
    peer_exited: bool,
}

struct Shared {
    state: Mutex<State>,
    changed: Condvar,
    from_peer: PipeEnd,
    to_peer: PipeEnd,
    incoming: IncomingStreams,
    windows: Arc<Windows>,
    writer: Arc<LinkWriter>,
    events: mpsc::UnboundedSender<LinkEvent>,
    /// What the other side makes this one hold.
    memory: LinkMemory,
    peer: Peer,
}

/// Who is at the other end.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Peer {
    /// Has no limit for one message: a large plan is one. The next frame waits until there is room.
    Parent,
    Child,
}

/// One side of a link: messages and byte streams in the frames of `link-frames.ts` (ADR-0014).
pub(super) struct StreamTransport {
    shared: Arc<Shared>,
    next_id: AtomicU32,
}

/// Not what waits and is open: nobody prints it, and every crate that has a link would get the code for it.
impl fmt::Debug for StreamTransport {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("StreamTransport")
            .finish_non_exhaustive()
    }
}

impl StreamTransport {
    /// Starts serving a link. What arrives waits in the events.
    pub(super) fn start(ends: LinkEnds, peer: Peer) -> io::Result<(Self, LinkEvents)> {
        let (events, received) = mpsc::unbounded_channel();
        let writer = Arc::<LinkWriter>::default();
        let memory = LinkMemory::default();
        let shared = Arc::new(Shared {
            state: Mutex::default(),
            changed: Condvar::new(),
            from_peer: ends.from_peer,
            to_peer: ends.to_peer,
            incoming: IncomingStreams::new(Arc::clone(&writer), memory.clone()),
            windows: Arc::new(Windows::new(LINK_WINDOW_BYTES)),
            writer,
            events,
            memory,
            peer,
        });
        let transport = Self {
            shared: Arc::clone(&shared),
            next_id: AtomicU32::new(1),
        };
        let started = [
            serve("link-out", &shared, Shared::write),
            serve("link-in", &shared, Shared::read),
        ];
        for thread in started {
            if let Err(error) = thread {
                transport.close();
                return Err(error);
            }
        }
        Ok((transport, received))
    }

    pub(super) fn send(&self, message: String) -> bool {
        if is_too_long(&message) {
            // The other side waits for it, so the link is of no use without it.
            let reason = format!("A message of {} bytes is too long to send", message.len());
            self.shared.fail(reason);
            return false;
        }
        self.shared.writer.send(message).is_ok()
    }

    pub(super) fn wait_until_sent(&self) -> bool {
        let Shared {
            writer, to_peer, ..
        } = &*self.shared;
        writer.write_sent(|header, payload| write_frame(to_peer, header, payload))
    }

    pub(super) fn waiting_bytes(&self) -> usize {
        self.shared.writer.waiting_bytes()
    }

    pub(super) fn open_stream(&self) -> Box<dyn OutgoingStream> {
        let next = |id| Some(next_stream_id(id));
        let id = self
            .next_id
            .try_update(Ordering::Relaxed, Ordering::Relaxed, next)
            .unwrap_or_else(|id| id);
        let window = self.shared.windows.open(id);
        Box::new(Outgoing::new(id, Arc::clone(&self.shared.writer), window))
    }

    pub(super) fn close(&self) {
        self.shared.close();
    }

    /// Waits until everything that was sent before the link was closed is with the peer. False after
    /// `limit`.
    pub(super) fn wait_until_written(&self, limit: Duration) -> bool {
        self.shared.wait(limit, |state| state.written)
    }

    /// Reports the end of the peer's process, after what it sent before.
    pub(super) fn peer_exited(&self, status: ExitStatus) {
        self.shared.lock().peer_exited = true;
        self.shared.changed.notify_all();
        if !self.shared.wait(DRAIN_TIMEOUT, |state| state.disconnected) {
            // Something the process started holds the link open.
            self.shared.close();
        }
        self.shared.tell(LinkEvent::Exited(status));
    }
}

fn serve(
    name: &str,
    link: &Arc<Shared>,
    run: impl FnOnce(&Shared) + Send + 'static,
) -> io::Result<()> {
    let link = Arc::clone(link);
    thread::Builder::new()
        .name(name.to_owned())
        .stack_size(STACK_BYTES)
        .spawn(move || run(&link))
        .map(drop)
}

fn write_frame(pipe: &PipeEnd, header: &[u8], payload: &[u8]) -> io::Result<()> {
    // A header alone would cost its own system call and wake the reader for a few bytes.
    let (first, rest) = payload.split_at(payload.len().min(JOINED_BYTES));
    pipe.write_all(&[header, first].concat())?;
    pipe.write_all(rest)
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait(&self, limit: Duration, done: impl Fn(&State) -> bool) -> bool {
        let state = self.lock();
        let waited = self
            .changed
            .wait_timeout_while(state, limit, |state| !done(state))
            .unwrap_or_else(PoisonError::into_inner);
        !waited.1.timed_out()
    }

    /// The user of the link may have dropped the events; then nobody wants to know.
    fn tell(&self, event: LinkEvent) {
        let _unheard = self.events.send(event);
    }

    /// Ends the link behind everything that was sent. The first call says why.
    fn end(&self, problem: Option<String>) {
        self.writer.close();
        // All of it under the lock: who sees the state finds the events sent.
        let mut state = self.lock();
        if state.disconnected {
            return;
        }
        state.disconnected = true;
        self.from_peer.close();
        self.incoming.disconnect();
        self.windows.close();
        if let Some(problem) = problem {
            self.tell(LinkEvent::Invalid(problem));
        }
        self.tell(LinkEvent::Disconnected);
        self.changed.notify_all();
    }

    fn close(&self) {
        self.end(None);
    }

    /// The peer, or this side, broke the rules of the link.
    fn fail(&self, problem: String) {
        self.end(Some(problem));
    }

    fn write(&self) {
        self.writer
            .write_until_closed(|header, payload| write_frame(&self.to_peer, header, payload));
        // When a write has failed, the peer went away. The thread that reads sees that too, after the
        // last that the peer sent.
        self.to_peer.close();
        self.lock().written = true;
        self.changed.notify_all();
    }

    fn read(&self) {
        let mut reader = LinkReader::default();
        let mut decoder = LinkFrameDecoder::default();
        let mut message = Vec::new();
        while let Some(chunk) = reader.read(&self.from_peer) {
            if let Err(problem) = self.receive(&mut decoder, &chunk, &mut message) {
                self.fail(problem);
                return;
            }
        }
        // The peer sends nothing more, or this side has closed the link.
        self.close();
    }

    /// Hands on what is in `chunk`; `message` holds the parts of a message that is not whole. The error says
    /// how the peer broke the rules.
    fn receive(
        &self,
        decoder: &mut LinkFrameDecoder,
        chunk: &Chunk<'_>,
        message: &mut Vec<u8>,
    ) -> Result<(), String> {
        let mut rest = chunk.bytes();
        while let Some(event) = decoder.next(&mut rest) {
            if !self.has_room(room_for(&event)) {
                return Err("Too much of its streams is unread".to_owned());
            }
            let opened = match event {
                LinkFrameEvent::Message { bytes, last } => {
                    if last && message.is_empty() {
                        self.message(bytes)?;
                    } else {
                        message.extend_from_slice(bytes);
                        if last {
                            // Its memory is given free too: most messages are short.
                            self.message(&std::mem::take(message))?;
                        }
                    }
                    None
                }
                LinkFrameEvent::Data { stream, bytes } => self
                    .incoming
                    .data(stream, chunk.keep(bytes))
                    .map_err(|OverCredit| format!("Stream {stream} exceeds its credit"))?,
                LinkFrameEvent::End { stream } => self.incoming.finish(stream, None),
                LinkFrameEvent::Abort { stream, reason } => {
                    let error = match reason {
                        0 => StreamError::Aborted,
                        reason => StreamError::Failed(reason),
                    };
                    self.incoming.finish(stream, Some(error))
                }
                LinkFrameEvent::Credit { stream, bytes } => {
                    // The stream may have ended meanwhile.
                    if let Some(window) = self.windows.get(stream) {
                        window.grant(bytes.into());
                    }
                    None
                }
                LinkFrameEvent::Close => {
                    self.close();
                    None
                }
                LinkFrameEvent::Invalid { reason } => return Err(reason),
            };
            if let Some(stream) = opened {
                self.arrived(LinkEvent::Stream(stream));
            }
        }
        Ok(())
    }

    fn message(&self, text: &[u8]) -> Result<(), String> {
        let text = str::from_utf8(text).map_err(|_| "A message that is not UTF-8")?;
        let held = match self.peer {
            Peer::Parent => self.memory.add(message_memory(text)),
            Peer::Child => {
                let cost = message_cost(text)?;
                if !self.has_room(cost) {
                    return Err("Too much of what it sent is not handled yet".to_owned());
                }
                self.memory.add(cost)
            }
        };
        let message = Json::parse(text).map_err(|_| "A message that is not JSON")?;
        self.arrived(LinkEvent::Message(message, held));
        Ok(())
    }

    /// Waits for room as long as that makes sense.
    fn has_room(&self, bytes: usize) -> bool {
        let pause = |time| self.wait(time, |state| state.disconnected || state.peer_exited);
        self.memory.wait_for_room(bytes, pause)
    }

    /// Nothing arrives after the end of the link.
    fn arrived(&self, event: LinkEvent) {
        let state = self.lock();
        if !state.disconnected {
            self.tell(event);
        }
    }
}
