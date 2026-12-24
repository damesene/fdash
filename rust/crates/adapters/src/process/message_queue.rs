//! No counterpart: Node writes a message to the channel within `process.send`. Here a thread writes, so
//! that `send` never waits, or whoever has to know that the messages are written.

use std::collections::VecDeque;
use std::io;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

/// How the messages of a link end, after everything that was sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum MessagesEnd {
    /// The peer has to read everything before the channel ends.
    Finish,
    Close,
}

#[derive(Debug, Default)]
struct Queue {
    messages: VecDeque<String>,
    /// Of messages that are not written yet, the one being written among them.
    waiting_bytes: usize,
    /// Nothing is added any more.
    end: Option<MessagesEnd>,
    /// A message could not be written.
    lost: bool,
}

/// The messages of a link on their way to its channel.
#[derive(Debug, Default)]
pub(super) struct MessageQueue {
    queue: Mutex<Queue>,
    changed: Condvar,
    /// Held while messages are written, so that they leave in the order they were sent in.
    writing: Mutex<()>,
}

impl MessageQueue {
    fn lock(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// False once the messages have ended. Never waits.
    pub(super) fn send(&self, message: String) -> bool {
        let mut queue = self.lock();
        if queue.end.is_some() {
            return false;
        }
        queue.waiting_bytes += message.len();
        queue.messages.push_back(message);
        self.changed.notify_one();
        true
    }

    pub(super) fn waiting_bytes(&self) -> usize {
        self.lock().waiting_bytes
    }

    /// Ends the channel behind everything that was sent. Only the first of these two counts.
    pub(super) fn finish(&self) {
        self.end(MessagesEnd::Finish);
    }

    pub(super) fn close(&self) {
        self.end(MessagesEnd::Close);
    }

    fn end(&self, end: MessagesEnd) {
        self.lock().end.get_or_insert(end);
        self.changed.notify_one();
    }

    /// Writes what was sent before, in the thread of the caller: waking another one for it takes longer
    /// than the writing. False when a message of the link was lost.
    pub(super) fn write_sent(&self, write: impl Fn(&str) -> io::Result<()>) -> bool {
        // Whoever writes at the moment may have the last message in hand.
        let _turn = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            let next = self.lock().messages.pop_front();
            let Some(message) = next else {
                return !self.lock().lost;
            };
            let written = write(&message);
            let mut queue = self.lock();
            queue.waiting_bytes -= message.len();
            if written.is_err() {
                queue.lost = true;
                queue.messages.clear();
                queue.waiting_bytes = 0;
                queue.end.get_or_insert(MessagesEnd::Close);
                self.changed.notify_one();
                return false;
            }
        }
    }

    /// Writes messages until their end and everything before it. The thread of the link runs it.
    pub(super) fn write_until_end(&self, write: impl Fn(&str) -> io::Result<()>) -> MessagesEnd {
        loop {
            let idle = |queue: &mut Queue| queue.messages.is_empty() && queue.end.is_none();
            let queue = self.changed.wait_while(self.lock(), idle);
            let end = queue.unwrap_or_else(PoisonError::into_inner).end;
            let written = self.write_sent(&write);
            match end {
                Some(MessagesEnd::Finish) if !written => return MessagesEnd::Close,
                Some(end) => return end,
                None => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Mutex, mpsc};
    use std::{io, thread};

    use super::{MessageQueue, MessagesEnd};

    #[test]
    fn who_waits_writes_what_was_sent_without_the_thread_of_the_link() {
        let queue = MessageQueue::default();
        let written = Mutex::new(Vec::new());
        let write = |message: &str| {
            written.lock().unwrap().push(message.to_owned());
            Ok(())
        };
        assert!(queue.send("a".into()));
        assert!(queue.send("b".into()));
        assert_eq!(queue.waiting_bytes(), 2);
        assert!(queue.write_sent(write));
        assert_eq!(queue.waiting_bytes(), 0);
        assert_eq!(*written.lock().unwrap(), ["a", "b"]);
    }

    #[test]
    fn messages_stay_in_order_when_the_thread_of_the_link_and_a_waiting_one_write() {
        let queue = MessageQueue::default();
        let written = Mutex::new(Vec::new());
        let write = |message: &str| {
            // Between taking a message and writing it the other one gets its chance.
            thread::yield_now();
            written.lock().unwrap().push(message.parse().unwrap());
            Ok(())
        };
        thread::scope(|scope| {
            scope.spawn(|| queue.write_until_end(write));
            for number in 0..5000 {
                queue.send(number.to_string());
                if number % 3 == 0 {
                    assert!(queue.write_sent(write));
                    assert_eq!(written.lock().unwrap().last(), Some(&number));
                }
            }
            queue.close();
        });
        assert!(written.lock().unwrap().iter().copied().eq(0..5000));
    }

    #[test]
    fn sending_goes_on_while_a_write_waits_for_a_full_link() {
        let queue = MessageQueue::default();
        let (started, writing) = mpsc::channel();
        let (go_on, full) = mpsc::channel::<()>();
        queue.send("a".into());
        thread::scope(|scope| {
            let queue = &queue;
            let caller = scope.spawn(move || {
                queue.write_sent(|_| {
                    started.send(()).unwrap();
                    // The link ends without the message.
                    full.recv().map_err(|_| io::ErrorKind::BrokenPipe.into())
                })
            });
            writing.recv().unwrap();
            assert!(queue.send("b".into()));
            assert_eq!(queue.waiting_bytes(), 2);
            drop(go_on);
            assert!(!caller.join().unwrap());
        });
        assert_eq!(queue.waiting_bytes(), 0);
    }

    #[test]
    fn the_first_end_counts_and_comes_after_what_was_sent() {
        let queue = MessageQueue::default();
        let written = Mutex::new(Vec::new());
        queue.send("a".into());
        queue.finish();
        queue.close();
        assert!(!queue.send("b".into()));
        let end = queue.write_until_end(|message| {
            written.lock().unwrap().push(message.to_owned());
            Ok(())
        });
        assert_eq!(end, MessagesEnd::Finish);
        assert_eq!(*written.lock().unwrap(), ["a"]);
    }

    #[test]
    fn a_failed_write_ends_the_messages_and_everyone_hears_of_the_loss() {
        let queue = MessageQueue::default();
        let fail = |_: &str| Err(io::Error::from(io::ErrorKind::BrokenPipe));
        queue.send("a".into());
        queue.send("b".into());
        assert!(!queue.write_sent(fail));
        assert!(!queue.send("c".into()));
        assert!(!queue.write_sent(|_| Ok(())));
        assert_eq!(queue.write_until_end(fail), MessagesEnd::Close);
    }
}
