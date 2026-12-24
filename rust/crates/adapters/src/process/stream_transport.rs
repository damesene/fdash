//! Counterpart of `packages/adapters-node/src/process/stream-transport.ts`.
//!
//! The pipes of a link block, so each has a thread of its own: two read, two write. The same code
//! serves the server and the worker, whose job threads wait blocking. Nothing here waits in the caller's thread.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use std::{io, thread};

use bytes::{Bytes, BytesMut};
use fdash_application::ports::{LinkEvent, LinkEvents, OutgoingStream, StreamError};
use fdash_contracts::{FrameDecoder, FrameEvent, next_stream_id};
use fdash_json::Json;
use fdash_os::process::{Channel, LinkEnds, PipeEnd};
use tokio::sync::mpsc;

use super::incoming_streams::{IncomingStreams, TooManyUnread, UnreadLimit};
use super::outgoing_stream::{ByteCommand, Outgoing};

/// How long the incoming bytes of a peer that went away may take to end (see [`Shared::peer_gone`]).
const DRAIN_TIMEOUT: Duration = Duration::from_secs(5);
/// Most bytes one read asks for. The socket pairs of Linux hold about 200 KiB; a named pipe of
/// Windows can hand over a whole frame with its header.
const READ_BYTES: usize = if cfg!(windows) {
    (1 << 20) + 8
} else {
    256 * 1024
};
/// Bytes of one allocation, which several reads fill.
const SLAB_BYTES: usize = if cfg!(windows) {
    4 * READ_BYTES
} else {
    2 << 20
};
/// A payload up to this length leaves in one write with its header.
const JOINED_BYTES: usize = 64 * 1024;
/// The stacks of the threads. A thread that reads messages parses them, nested up to a limit.
const STACK_BYTES: usize = 1 << 20;

#[derive(Debug)]
enum MessageCommand {
    Send(String),
    /// The peer has to read everything that was sent before the channel ends.
    Finish,
    Close,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Phase {
    #[default]
    Open,
    /// The peer's messages have ended; its bytes may still be on the way in.
    PeerGone,
    /// The link is gone, and its user was told.
    Disconnected,
}

#[derive(Debug, Default)]
struct State {
    phase: Phase,
    input_ended: bool,
    /// The threads that write have ended, so everything sent is with the peer or lost.
    messages_written: bool,
    bytes_written: bool,
}

#[derive(Debug)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
    channel: Channel,
    bytes_in: PipeEnd,
    bytes_out: PipeEnd,
    incoming: IncomingStreams,
    events: mpsc::UnboundedSender<LinkEvent>,
    messages: mpsc::UnboundedSender<MessageCommand>,
    bytes: mpsc::UnboundedSender<ByteCommand>,
}

/// One side of a link: JSON messages over Node's channel, frames over two byte pipes (ADR-0014).
#[derive(Debug)]
pub(super) struct StreamTransport {
    shared: Arc<Shared>,
    next_id: AtomicU32,
}

impl StreamTransport {
    /// Starts serving a link. What arrives waits in the events.
    pub(super) fn start(ends: LinkEnds, unread: UnreadLimit) -> io::Result<(Self, LinkEvents)> {
        let (events, received) = mpsc::unbounded_channel();
        let (messages, message_commands) = mpsc::unbounded_channel();
        let (bytes, byte_commands) = mpsc::unbounded_channel();
        let shared = Arc::new(Shared {
            state: Mutex::default(),
            changed: Condvar::new(),
            channel: ends.messages,
            bytes_in: ends.bytes_in,
            bytes_out: ends.bytes_out,
            incoming: IncomingStreams::new(unread),
            events,
            messages,
            bytes,
        });
        let transport = Self {
            shared: Arc::clone(&shared),
            next_id: AtomicU32::new(1),
        };
        let started = [
            serve("link-out", &shared, |link| {
                link.write_messages(message_commands);
            }),
            serve("link-bytes-out", &shared, |link| {
                link.write_bytes(byte_commands);
            }),
            serve("link-bytes-in", &shared, Shared::read_bytes),
            serve("link-in", &shared, Shared::read_messages),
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
        let phase = self.shared.lock().phase;
        phase == Phase::Open
            && self
                .shared
                .messages
                .send(MessageCommand::Send(message))
                .is_ok()
    }

    pub(super) fn open_stream(&self) -> Box<dyn OutgoingStream> {
        let next = |id| Some(next_stream_id(id));
        let id = self
            .next_id
            .try_update(Ordering::Relaxed, Ordering::Relaxed, next)
            .unwrap_or_else(|id| id);
        Box::new(Outgoing::new(id, self.shared.bytes.clone()))
    }

    pub(super) fn close(&self) {
        self.shared.close();
    }

    /// Closes the link as [`StreamTransport::close`] does, but its channel only once the peer has read
    /// everything.
    pub(super) fn finish(&self) {
        // Before the `Close` of closing the link.
        let _ended = self.shared.messages.send(MessageCommand::Finish);
        self.shared.close();
    }

    /// Waits until everything that was sent before the link was closed is with the peer. False after
    /// `limit`.
    pub(super) fn wait_until_written(&self, limit: Duration) -> bool {
        self.shared
            .wait(limit, |state| state.messages_written && state.bytes_written)
    }

    /// Reports the end of the peer's process, after what it sent before.
    pub(super) fn peer_exited(&self, status: fdash_application::ports::ExitStatus) {
        if !self
            .shared
            .wait(DRAIN_TIMEOUT, |state| state.phase == Phase::Disconnected)
        {
            // Something the process started holds the link open.
            self.shared.channel.close();
            self.shared.disconnect();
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

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn change(&self, change: impl FnOnce(&mut State)) {
        change(&mut self.lock());
        self.changed.notify_all();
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

    fn close(&self) {
        // Behind everything that was sent.
        let _ended = self.messages.send(MessageCommand::Close);
        self.disconnect();
    }

    fn disconnect(&self) {
        // All of it under the lock: who sees the phase finds the event sent.
        let mut state = self.lock();
        if state.phase == Phase::Disconnected {
            return;
        }
        state.phase = Phase::Disconnected;
        // The peer may wait for our bytes, which only their end ends.
        let _ended = self.bytes.send(ByteCommand::Close);
        self.bytes_in.close();
        self.incoming.disconnect();
        self.tell(LinkEvent::Disconnected);
        self.changed.notify_all();
    }

    /// The peer's messages have ended (it exited or closed the link). They and the bytes travel on
    /// independent pipes, so frames the peer wrote before it went may still be unread: the link ends
    /// only when the incoming bytes have ended too, and every stream that completed before still
    /// completes. Nothing is sent any more. Bytes that do not end (a stream nobody reads holds them up)
    /// end the link after [`DRAIN_TIMEOUT`].
    fn peer_gone(&self) {
        self.change(|state| state.phase = state.phase.max(Phase::PeerGone));
        let _ended = self.bytes.send(ByteCommand::Close);
        self.wait(DRAIN_TIMEOUT, |state| {
            state.input_ended || state.phase == Phase::Disconnected
        });
        self.disconnect();
        // The thread that writes messages ends as well.
        let _ended = self.messages.send(MessageCommand::Close);
    }

    fn read_messages(&self) {
        let mut reader = self.channel.reader();
        while let Ok(Some(text)) = reader.read_message() {
            let message = str::from_utf8(&text).ok().map(Json::parse);
            match message {
                Some(Ok(message)) if is_internal(&message) => {}
                Some(Ok(message)) => {
                    if self.lock().phase != Phase::Disconnected {
                        self.tell(LinkEvent::Message(message));
                    }
                }
                // Not messages: the peer is broken, so the link ends.
                Some(Err(_)) | None => {
                    self.close();
                    break;
                }
            }
        }
        self.peer_gone();
    }

    fn write_messages(&self, mut commands: mpsc::UnboundedReceiver<MessageCommand>) {
        let last = loop {
            match commands.blocking_recv() {
                Some(MessageCommand::Send(message)) if self.channel.write(&message).is_ok() => {}
                command => break command,
            }
        };
        if let Some(MessageCommand::Finish) = last {
            self.channel.wait_until_read();
        }
        self.channel.close();
        self.change(|state| state.messages_written = true);
    }

    fn write_bytes(&self, mut commands: mpsc::UnboundedReceiver<ByteCommand>) {
        while let Some(ByteCommand::Frame {
            header,
            payload,
            written,
        }) = commands.blocking_recv()
        {
            if self.write_frame(header, &payload).is_err() {
                // The peer went away: its messages tell when the link ends, and may still hold the last.
                break;
            }
            // The stream may be gone already.
            let _unheard = written.send(());
        }
        self.bytes_out.close();
        self.change(|state| state.bytes_written = true);
    }

    fn write_frame(&self, header: [u8; 8], payload: &[u8]) -> io::Result<()> {
        // A header alone would cost its own system call and wake the reader for eight bytes.
        let (first, rest) = payload.split_at(payload.len().min(JOINED_BYTES));
        self.bytes_out.write_all(&[&header, first].concat())?;
        self.bytes_out.write_all(rest)
    }

    fn read_bytes(&self) {
        let mut decoder = FrameDecoder::default();
        let mut slab = BytesMut::new();
        loop {
            if slab.len() < READ_BYTES {
                slab = BytesMut::zeroed(SLAB_BYTES);
            }
            let space = slab.get_mut(..READ_BYTES).unwrap_or_default();
            let Ok(read @ 1..) = self.bytes_in.read(space) else {
                break;
            };
            let chunk = slab.split_to(read).freeze();
            if !self.receive(&mut decoder, &chunk) {
                // The peer is broken, so the link ends.
                self.close();
                break;
            }
            self.incoming.wait_for_readers();
        }
        self.change(|state| state.input_ended = true);
    }

    /// Payloads are handed on as views of `chunk`. False when the bytes are not frames or
    /// more than the peer may send.
    fn receive(&self, decoder: &mut FrameDecoder, chunk: &Bytes) -> bool {
        let mut rest: &[u8] = chunk;
        while let Some(event) = decoder.next(&mut rest) {
            let opened = match event {
                FrameEvent::Data { stream_id, bytes } => {
                    match self.incoming.data(stream_id, chunk.slice_ref(bytes)) {
                        Ok(opened) => opened,
                        Err(TooManyUnread) => return false,
                    }
                }
                FrameEvent::End { stream_id } => self.incoming.finish(stream_id, None),
                FrameEvent::Abort { stream_id } => {
                    self.incoming.finish(stream_id, Some(StreamError::Aborted))
                }
                FrameEvent::Invalid { .. } => return false,
            };
            if let Some(stream) = opened {
                self.tell(LinkEvent::Stream(stream));
            }
        }
        true
    }
}

/// Whether Node's channel sent the message for itself, which its own receiver hides too.
fn is_internal(message: &Json) -> bool {
    let command = message.as_object().and_then(|object| object.get("cmd"));
    let Some(Json::Text(command)) = command else {
        return false;
    };
    command
        .as_str()
        .is_some_and(|command| command.starts_with("NODE_"))
}
