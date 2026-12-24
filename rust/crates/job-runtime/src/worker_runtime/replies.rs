//! No counterpart: the promises by which the Node worker waits for an answer of the supervisor.

use std::collections::HashMap;
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Mutex, MutexGuard, PoisonError};

/// What threads of the job wait for and the thread that reads messages hands to them, by number.
#[derive(Debug)]
pub struct Replies<T>(Mutex<State<T>>);

#[derive(Debug)]
struct State<T> {
    last: u64,
    closed: bool,
    waiting: HashMap<u64, SyncSender<T>>,
}

impl<T> Default for Replies<T> {
    fn default() -> Self {
        Self(Mutex::new(State {
            last: 0,
            closed: false,
            waiting: HashMap::new(),
        }))
    }
}

impl<T> Replies<T> {
    fn lock(&self) -> MutexGuard<'_, State<T>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Sends a request under a new number and waits for its answer; `None` once they are closed, and
    /// then nothing is sent.
    pub fn ask(&self, send: impl FnOnce(u64)) -> Option<T> {
        let (sender, reply) = sync_channel(1);
        let number = {
            let mut state = self.lock();
            if state.closed {
                return None;
            }
            state.last += 1;
            let number = state.last;
            state.waiting.insert(number, sender);
            number
        };
        send(number);
        reply.recv().ok()
    }

    /// Hands an answer over. One that nobody waits for (it raced a cancel) is ignored.
    pub fn answered(&self, number: u64, answer: T) {
        let waiting = self.lock().waiting.remove(&number);
        if let Some(sender) = waiting {
            // Its place is free: only one answer is ever sent to it.
            let _sent = sender.try_send(answer);
        }
    }

    /// Ends every waiting without an answer, now and from now on.
    pub fn close(&self) {
        let mut state = self.lock();
        state.closed = true;
        state.waiting.clear();
    }
}

#[cfg(test)]
mod tests {
    use std::thread;

    use super::Replies;

    #[test]
    fn each_request_gets_its_own_answer() {
        let replies = Replies::default();
        thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| {
                    let mut asked = 0;
                    let answer = replies.ask(|number| {
                        asked = number;
                        replies.answered(number + 100, 0);
                        replies.answered(number, number * 2);
                        replies.answered(number, 0);
                    });
                    assert_eq!(answer, Some(asked * 2));
                });
            }
        });
    }

    #[test]
    fn closing_ends_the_waiting_and_nothing_is_asked_any_more() {
        let replies = Replies::<()>::default();
        assert_eq!(replies.ask(|_| replies.close()), None);
        assert_eq!(replies.ask(|_| panic!("Asked after the end")), None);
    }
}
