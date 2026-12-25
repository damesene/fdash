//! Writes a link with a thread of its own, so that nobody who sends waits, except whoever has to know that
//! the messages are written.

use std::collections::VecDeque;
use std::io;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

use bytes::Bytes;
use fdash_application::ports::LinkClosed;
use fdash_contracts::{LinkFrameEncoder, LinkFrameKind, MAX_LINK_MESSAGE_BYTES};
use tokio::sync::oneshot;

/// A frame of a stream on its way.
#[derive(Debug)]
pub(super) struct StreamFrame {
    pub(super) kind: LinkFrameKind,
    pub(super) stream: u32,
    pub(super) payload: Bytes,
    /// Why the stream failed, of the frame that aborts it; 0 says nothing.
    pub(super) reason: u8,
    /// Hears that the frame was written; dropped when it cannot be.
    pub(super) written: oneshot::Sender<()>,
}

#[derive(Debug, Default)]
struct Queue {
    messages: VecDeque<String>,
    /// Bytes of a stream that were taken here: the peer may send as many more.
    credits: VecDeque<(u32, usize)>,
    frames: VecDeque<StreamFrame>,
    /// Of messages that are not written yet, the one being written among them.
    waiting_bytes: usize,
    /// How many messages were ever sent and written.
    sent: u64,
    written: u64,
    encoder: LinkFrameEncoder,
    /// Somebody writes at the moment. Only one does, so the frames leave in the order of their numbers.
    is_writing: bool,
    /// Nothing is added any more.
    closed: bool,
    /// Something could not be written, and nothing after it is.
    lost: bool,
}

enum Next {
    Message(String),
    Credit(u32, usize),
    Frame(StreamFrame),
}

impl Queue {
    /// What is written next: messages and credit before every frame of a stream.
    fn next(&mut self) -> Option<Next> {
        let message = self.messages.pop_front().map(Next::Message);
        let credit = || {
            let (stream, bytes) = self.credits.pop_front()?;
            Some(Next::Credit(stream, bytes))
        };
        message
            .or_else(credit)
            .or_else(|| self.frames.pop_front().map(Next::Frame))
    }
}

/// Everything on its way to the peer.
#[derive(Debug, Default)]
pub(super) struct LinkWriter {
    queue: Mutex<Queue>,
    changed: Condvar,
}

impl LinkWriter {
    fn lock(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn add(&self, add: impl FnOnce(&mut Queue)) -> Result<(), LinkClosed> {
        let mut queue = self.lock();
        if queue.closed {
            return Err(LinkClosed);
        }
        add(&mut queue);
        drop(queue);
        self.changed.notify_all();
        Ok(())
    }

    /// Never waits. The message is at most [`MAX_LINK_MESSAGE_BYTES`] long.
    pub(super) fn send(&self, message: String) -> Result<(), LinkClosed> {
        self.add(|queue| {
            queue.waiting_bytes += message.len();
            queue.sent += 1;
            queue.messages.push_back(message);
        })
    }

    pub(super) fn grant(&self, stream: u32, bytes: usize) {
        // On a closed link the stream has failed anyway.
        let _closed = self.add(|queue| queue.credits.push_back((stream, bytes)));
    }

    pub(super) fn frame(&self, frame: StreamFrame) -> Result<(), LinkClosed> {
        self.add(|queue| queue.frames.push_back(frame))
    }

    pub(super) fn waiting_bytes(&self) -> usize {
        self.lock().waiting_bytes
    }

    /// Ends the link behind everything that was added.
    pub(super) fn close(&self) {
        self.lock().closed = true;
        self.changed.notify_all();
    }

    /// Writes the messages that were sent before, in the thread of the caller: waking another one for it takes
    /// longer than the writing. False when a message of the link was lost.
    pub(super) fn write_sent(&self, write: impl Fn(&[u8], &[u8]) -> io::Result<()>) -> bool {
        let mut queue = self.lock();
        let last = queue.sent;
        loop {
            if queue.lost {
                return false;
            }
            if queue.written >= last {
                return true;
            }
            if queue.is_writing {
                queue = self
                    .changed
                    .wait(queue)
                    .unwrap_or_else(PoisonError::into_inner);
                continue;
            }
            // There is a message, so this is one.
            let Some(next) = queue.next() else {
                return true;
            };
            queue = self.write_next(queue, next, &write);
        }
    }

    /// Writes until the link is closed, everything before that, and the frame that says so. The thread of the
    /// link runs it.
    pub(super) fn write_until_closed(&self, write: impl Fn(&[u8], &[u8]) -> io::Result<()>) {
        let mut queue = self.lock();
        loop {
            if !queue.is_writing {
                if let Some(next) = queue.next() {
                    queue = self.write_next(queue, next, &write);
                    continue;
                }
                if queue.closed {
                    let header = queue.encoder.header(LinkFrameKind::Close, 0, 0);
                    if let (Ok(header), false) = (header, queue.lost) {
                        // A peer that is gone needs no such word.
                        let _gone = write(&header, &[]);
                    }
                    return;
                }
            }
            queue = self
                .changed
                .wait(queue)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    fn write_next<'a>(
        &'a self,
        mut queue: MutexGuard<'a, Queue>,
        next: Next,
        write: impl Fn(&[u8], &[u8]) -> io::Result<()>,
    ) -> MutexGuard<'a, Queue> {
        let (kind, stream, length, payload) = match &next {
            Next::Message(text) => (LinkFrameKind::Message, 0, text.len(), text.as_bytes()),
            Next::Credit(stream, bytes) => (LinkFrameKind::Credit, *stream, *bytes, &[][..]),
            Next::Frame(frame) => {
                let payload = &frame.payload[..];
                let length = match frame.kind {
                    LinkFrameKind::Abort => frame.reason.into(),
                    _ => payload.len(),
                };
                (frame.kind, frame.stream, length, payload)
            }
        };
        let header = queue.encoder.header(kind, stream, length);
        queue.is_writing = true;
        drop(queue);
        let written = match header {
            Ok(header) => write(&header, payload),
            Err(reason) => Err(io::Error::other(reason)),
        };
        let mut queue = self.lock();
        queue.is_writing = false;
        if written.is_ok() {
            match next {
                Next::Message(message) => {
                    queue.waiting_bytes -= message.len();
                    queue.written += 1;
                }
                Next::Credit(..) => {}
                Next::Frame(frame) => {
                    // The stream may be gone already.
                    let _unheard = frame.written.send(());
                }
            }
        } else {
            queue.lost = true;
            queue.closed = true;
            queue.waiting_bytes = 0;
            queue.messages.clear();
            queue.credits.clear();
            queue.frames.clear();
        }
        self.changed.notify_all();
        queue
    }
}

/// Whether a link can carry the message.
pub(super) fn is_too_long(message: &str) -> bool {
    u64::try_from(message.len()).is_ok_and(|length| length > MAX_LINK_MESSAGE_BYTES)
}

#[cfg(test)]
mod tests {
    use std::io::Write as _;
    use std::sync::{Mutex, mpsc};
    use std::{io, thread};

    use bytes::Bytes;
    use fdash_contracts::{LinkFrameDecoder, LinkFrameEvent, LinkFrameKind};
    use tokio::sync::oneshot;

    use super::{LinkWriter, StreamFrame};

    /// What was written, as the peer reads it.
    #[derive(Default)]
    struct Written(Mutex<Vec<u8>>);

    impl Written {
        fn write(&self, header: &[u8], payload: &[u8]) -> io::Result<()> {
            let mut bytes = self.0.lock().unwrap();
            bytes.write_all(header)?;
            bytes.write_all(payload)
        }

        fn frames(&self) -> Vec<String> {
            let bytes = self.0.lock().unwrap();
            let (mut rest, mut decoder) = (&bytes[..], LinkFrameDecoder::default());
            std::iter::from_fn(|| decoder.next(&mut rest))
                .filter(|event| *event != LinkFrameEvent::Close)
                .map(|event| match event {
                    LinkFrameEvent::Message { bytes, .. } => {
                        String::from_utf8(bytes.to_vec()).unwrap()
                    }
                    LinkFrameEvent::Data { stream, bytes } => {
                        format!("{stream}: {}", bytes.len())
                    }
                    other => format!("{other:?}"),
                })
                .collect()
        }
    }

    fn data(stream: u32, bytes: usize) -> (StreamFrame, oneshot::Receiver<()>) {
        let (written, done) = oneshot::channel();
        let payload = Bytes::from(vec![7; bytes]);
        let kind = LinkFrameKind::Data;
        let frame = StreamFrame {
            kind,
            stream,
            payload,
            reason: 0,
            written,
        };
        (frame, done)
    }

    #[test]
    fn who_waits_writes_what_was_sent_without_the_thread_of_the_link() {
        let (writer, written) = (LinkWriter::default(), Written::default());
        writer.send("a".into()).unwrap();
        writer.send("b".into()).unwrap();
        assert_eq!(writer.waiting_bytes(), 2);
        assert!(writer.write_sent(|header, payload| written.write(header, payload)));
        assert_eq!(writer.waiting_bytes(), 0);
        assert_eq!(written.frames(), ["a", "b"]);
    }

    #[test]
    fn messages_and_credit_go_before_the_frames_that_wait() {
        let (writer, written) = (LinkWriter::default(), Written::default());
        let (first, mut first_done) = data(1, 10);
        writer.frame(first).unwrap();
        writer.frame(data(2, 20).0).unwrap();
        writer.grant(5, 1);
        writer.send("cancel".into()).unwrap();
        assert!(writer.write_sent(|header, payload| written.write(header, payload)));
        // It waits for its message only.
        assert_eq!(written.frames(), ["cancel"]);
        assert!(first_done.try_recv().is_err());
        writer.close();
        writer.write_until_closed(|header, payload| written.write(header, payload));
        assert!(first_done.try_recv().is_ok());
        let credit = "Credit { stream: 5, bytes: 1 }";
        assert_eq!(written.frames(), ["cancel", credit, "1: 10", "2: 20"]);
    }

    #[test]
    fn messages_stay_in_order_when_the_thread_of_the_link_and_a_waiting_one_write() {
        let (writer, written) = (LinkWriter::default(), Written::default());
        let write = |header: &[u8], payload: &[u8]| {
            // Between taking a message and writing it the other one gets its chance.
            thread::yield_now();
            written.write(header, payload)
        };
        thread::scope(|scope| {
            scope.spawn(|| writer.write_until_closed(write));
            for number in 0..5000 {
                writer.send(number.to_string()).unwrap();
                if number % 3 == 0 {
                    assert!(writer.write_sent(write));
                    assert_eq!(writer.waiting_bytes(), 0);
                }
            }
            writer.close();
        });
        let expected = (0..5000).map(|number| number.to_string());
        assert!(written.frames().into_iter().eq(expected));
    }

    #[test]
    fn sending_goes_on_while_a_write_waits_for_a_full_link() {
        let writer = LinkWriter::default();
        let (started, writing) = mpsc::channel();
        let (go_on, full) = mpsc::channel::<()>();
        writer.send("a".into()).unwrap();
        thread::scope(|scope| {
            let writer = &writer;
            let caller = scope.spawn(move || {
                writer.write_sent(|_, _| {
                    started.send(()).unwrap();
                    // The link ends without the message.
                    full.recv().map_err(|_| io::ErrorKind::BrokenPipe.into())
                })
            });
            writing.recv().unwrap();
            writer.send("b".into()).unwrap();
            assert_eq!(writer.waiting_bytes(), 2);
            drop(go_on);
            assert!(!caller.join().unwrap());
        });
        assert_eq!(writer.waiting_bytes(), 0);
    }

    #[test]
    fn the_end_comes_after_what_was_sent() {
        let (writer, written) = (LinkWriter::default(), Written::default());
        writer.send("a".into()).unwrap();
        writer.close();
        assert!(writer.send("b".into()).is_err());
        writer.write_until_closed(|header, payload| written.write(header, payload));
        assert_eq!(written.frames(), ["a"]);
    }

    #[test]
    fn a_failed_write_ends_the_link_and_everyone_hears_of_the_loss() {
        let writer = LinkWriter::default();
        let fail = |_: &[u8], _: &[u8]| Err(io::Error::from(io::ErrorKind::BrokenPipe));
        writer.send("a".into()).unwrap();
        writer.send("b".into()).unwrap();
        let (frame, mut done) = data(1, 1);
        writer.frame(frame).unwrap();
        assert!(!writer.write_sent(fail));
        assert!(writer.send("c".into()).is_err());
        assert!(!writer.write_sent(|_, _| Ok(())));
        assert_eq!(done.try_recv(), Err(oneshot::error::TryRecvError::Closed));
        writer.write_until_closed(fail);
    }
}
