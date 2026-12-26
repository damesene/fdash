//! What a running screen of a plugin and its user interface tell each other.

use std::fmt;
use std::sync::{Mutex, MutexGuard, PoisonError};

use fdash_json::Json;
use tokio::sync::watch;

/// Most messages that wait for a plugin; one that takes none for so long is of no use to anybody.
const MOST_WAITING: usize = 10_000;

/// Hears an update of the plugin. It must not wait.
type OnUpdate = Box<dyn Fn(Json) + Send + Sync>;

/// Both ends of one opened screen: the messages for the plugin wait here until it takes them, and its updates go on to
/// whoever opened it. The adapter that runs the plugin serves the host functions `screen.next` and `screen.update`
/// from it.
pub struct ScreenLink {
    waiting: Mutex<Waiting>,
    state: watch::Sender<LinkState>,
    on_update: OnUpdate,
}

#[derive(Default)]
struct Waiting {
    messages: Vec<Json>,
    /// The number of the last message that came.
    last: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct LinkState {
    is_closed: bool,
    /// The number of the first message that waits, when one does.
    first: Option<u64>,
}

impl fmt::Debug for ScreenLink {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "ScreenLink({:?})", *self.state.borrow())
    }
}

impl ScreenLink {
    pub fn new(on_update: impl Fn(Json) + Send + Sync + 'static) -> Self {
        Self {
            waiting: Mutex::default(),
            state: watch::Sender::default(),
            on_update: Box::new(on_update),
        }
    }

    /// Adds messages with their numbers; those the link had already are left out. `false` when too many wait.
    pub fn send(&self, messages: impl IntoIterator<Item = (u64, Json)>) -> bool {
        let mut waiting = self.waiting();
        for (number, message) in messages {
            if number <= waiting.last {
                continue;
            }
            waiting.last = number;
            waiting.messages.push(message);
            self.state.send_if_modified(|state| {
                let is_first = state.first.is_none();
                state.first.get_or_insert(number);
                is_first
            });
        }
        waiting.messages.len() <= MOST_WAITING
    }

    pub fn close(&self) {
        self.state.send_modify(|state| state.is_closed = true);
    }

    /// Waits for messages and takes all there are; `None` once the link is closed. Nothing is lost when it is given up.
    pub async fn next(&self) -> Option<Vec<Json>> {
        let mut state = self.state.subscribe();
        let is_ready = |state: &LinkState| state.is_closed || state.first.is_some();
        loop {
            // It fails only without its sender, which `self` holds.
            let is_closed = state
                .wait_for(is_ready)
                .await
                .map_or(true, |state| state.is_closed);
            if is_closed {
                return None;
            }
            // The lock is held over both: a message that came in between would wait without anybody being told.
            let mut waiting = self.waiting();
            let messages = std::mem::take(&mut waiting.messages);
            self.state.send_modify(|state| state.first = None);
            drop(waiting);
            if !messages.is_empty() {
                return Some(messages);
            }
        }
    }

    /// Waits until the link is closed.
    pub async fn closed(&self) {
        let mut state = self.state.subscribe();
        let _closed = state.wait_for(|state| state.is_closed).await;
    }

    /// Waits until a message waits and answers its number.
    pub async fn waiting_since(&self) -> u64 {
        let mut state = self.state.subscribe();
        let state = state.wait_for(|state| state.first.is_some()).await;
        state.ok().and_then(|state| state.first).unwrap_or_default()
    }

    /// Waits until the message with this number is no longer the first that waits.
    pub async fn taken(&self, number: u64) {
        let mut state = self.state.subscribe();
        let _taken = state.wait_for(|state| state.first != Some(number)).await;
    }

    pub fn update(&self, update: Json) {
        if !self.state.borrow().is_closed {
            (self.on_update)(update);
        }
    }

    fn waiting(&self) -> MutexGuard<'_, Waiting> {
        self.waiting.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use std::pin::pin;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::task::{Context, Poll, Wake, Waker};
    use std::thread::{self, Thread};
    use std::time::Duration;

    use super::ScreenLink;

    struct Unpark(Thread, AtomicBool);

    impl Wake for Unpark {
        fn wake(self: Arc<Self>) {
            self.1.store(true, Ordering::Release);
            self.0.unpark();
        }
    }

    /// Runs a future on this thread; `None` when nobody woke it for long.
    fn wait_for<T>(future: impl Future<Output = T>) -> Option<T> {
        let unpark = Arc::new(Unpark(thread::current(), AtomicBool::new(false)));
        let waker = Waker::from(Arc::clone(&unpark));
        let mut future = pin!(future);
        loop {
            if let Poll::Ready(value) = future.as_mut().poll(&mut Context::from_waker(&waker)) {
                return Some(value);
            }
            // One of the rounds may end at once, by a wake that came before the last look.
            let is_woken = (0..5).any(|_| {
                if !unpark.1.load(Ordering::Acquire) {
                    thread::park_timeout(Duration::from_secs(1));
                }
                unpark.1.swap(false, Ordering::AcqRel)
            });
            if !is_woken {
                return None;
            }
        }
    }

    #[test]
    fn a_message_that_comes_while_others_are_taken_is_not_left_waiting() {
        const PAIRS: u64 = 100_000;
        let link = ScreenLink::new(|_| ());
        let taken = AtomicU64::new(0);
        thread::scope(|scope| {
            scope.spawn(|| {
                for pair in 0..PAIRS {
                    // Nothing comes after the second one, so nothing else would wake whoever waits.
                    while taken.load(Ordering::Acquire) < pair * 2 {
                        if link.state.borrow().is_closed {
                            return;
                        }
                        std::hint::spin_loop();
                    }
                    link.send([(pair * 2 + 1, 1.into())]);
                    link.send([(pair * 2 + 2, 2.into())]);
                }
            });
            while taken.load(Ordering::Acquire) < PAIRS * 2 {
                let Some(messages) = wait_for(link.next()).flatten() else {
                    link.close();
                    panic!("a message waits and nobody is told");
                };
                taken.fetch_add(messages.len() as u64, Ordering::AcqRel);
            }
        });
    }
}
