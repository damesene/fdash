//! Runs futures on the test's thread until nothing changes any more, so that a test hangs nowhere and waits
//! for no time.

use std::fmt;
use std::future::poll_fn;
use std::pin::pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Wake, Waker};

use futures_util::future::BoxFuture;

use super::recording::lock;
use crate::ports::TaskSpawner;

/// Runs a future and the tasks it starts, on the test's thread, until nothing can go on. Copies share
/// their tasks.
#[derive(Clone, Default)]
pub struct TestTasks(Arc<Mutex<Vec<BoxFuture<'static, ()>>>>);

#[derive(Default)]
struct Woken(AtomicBool);

impl Wake for Woken {
    fn wake(self: Arc<Self>) {
        self.0.store(true, Ordering::SeqCst);
    }
}

impl TestTasks {
    /// Runs `future` to its end, and the tasks as far as it needs them.
    ///
    /// # Panics
    /// When it waits for something no task will bring.
    pub fn run<T>(&self, future: impl Future<Output = T>) -> T {
        let mut future = pin!(future);
        let result = self.drive(|context| match future.as_mut().poll(context) {
            Poll::Ready(result) => Some(result),
            Poll::Pending => None,
        });
        result.expect("the future waits for something that never comes")
    }

    /// Runs the tasks until each has ended or waits.
    pub fn settle(&self) {
        self.drive(|_| None::<()>);
    }

    fn drive<T>(&self, mut poll: impl FnMut(&mut Context<'_>) -> Option<T>) -> Option<T> {
        let woken = Arc::new(Woken::default());
        let waker = Waker::from(Arc::clone(&woken));
        let mut context = Context::from_waker(&waker);
        loop {
            woken.0.store(false, Ordering::SeqCst);
            if let Some(result) = poll(&mut context) {
                return Some(result);
            }
            let mut tasks = std::mem::take(&mut *lock(&self.0));
            let before = tasks.len();
            tasks.retain_mut(|task| task.as_mut().poll(&mut context).is_pending());
            let ended = tasks.len() < before;
            let mut started = lock(&self.0);
            let any_started = !started.is_empty();
            tasks.append(&mut started);
            *started = tasks;
            if !ended && !any_started && !woken.0.load(Ordering::SeqCst) {
                return None;
            }
        }
    }
}

impl TaskSpawner for TestTasks {
    fn spawn(&self, task: BoxFuture<'static, ()>) {
        lock(&self.0).push(task);
    }
}

impl fmt::Debug for TestTasks {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("TestTasks")
    }
}

/// [`TestTasks::run`] for a future that starts no tasks.
pub fn run<T>(future: impl Future<Output = T>) -> T {
    TestTasks::default().run(future)
}

/// Lets the other tasks go on, as waiting for an answer does.
pub(super) async fn others_first() {
    let mut has_waited = false;
    let wait = |context: &mut Context<'_>| {
        if has_waited {
            return Poll::Ready(());
        }
        has_waited = true;
        context.waker().wake_by_ref();
        Poll::Pending
    };
    poll_fn(wait).await;
}
