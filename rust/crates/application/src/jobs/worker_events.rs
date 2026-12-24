//! Counterpart of the worker's `listener` in `packages/application/src/jobs/job-coordinator.ts`.

use std::future::poll_fn;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::task::{Context, Poll, Waker};

use tokio::sync::mpsc::UnboundedReceiver;

use crate::ports::WorkerEvent;

/// What a worker reported and nobody has handled yet. An event leaves it only when it is handled, so a
/// restart that stops the worker finds every one that is left.
pub(super) struct WorkerEvents(Mutex<Unhandled>);

struct Unhandled {
    receiver: UnboundedReceiver<WorkerEvent>,
    next: Option<WorkerEvent>,
    /// The task that waits for the next event in the normal course.
    listener: Option<Waker>,
    is_claimed: bool,
}

impl WorkerEvents {
    pub(super) fn new(receiver: UnboundedReceiver<WorkerEvent>) -> Self {
        Self(Mutex::new(Unhandled {
            receiver,
            next: None,
            listener: None,
            is_claimed: false,
        }))
    }

    /// Returns when there is an event, none will come any more, or a restart has claimed them.
    pub(super) async fn wait(&self) {
        poll_fn(|context| self.poll_wait(context)).await;
    }

    fn poll_wait(&self, context: &mut Context<'_>) -> Poll<()> {
        let mut unhandled = self.lock();
        if unhandled.is_claimed {
            return Poll::Ready(());
        }
        if unhandled.next.is_none() {
            match unhandled.receiver.poll_recv(context) {
                Poll::Ready(event) => unhandled.next = event,
                Poll::Pending => {
                    unhandled.listener = Some(context.waker().clone());
                    return Poll::Pending;
                }
            }
        }
        Poll::Ready(())
    }

    pub(super) fn take(&self) -> Option<WorkerEvent> {
        let mut unhandled = self.lock();
        let next = unhandled.next.take();
        next.or_else(|| unhandled.receiver.try_recv().ok())
    }

    /// Takes the events over from the task that waits for them, which ends. The channel wakes only the
    /// last one who asked, so two could not wait side by side.
    pub(super) fn claim(&self) {
        let listener = {
            let mut unhandled = self.lock();
            unhandled.is_claimed = true;
            unhandled.listener.take()
        };
        if let Some(listener) = listener {
            listener.wake();
        }
    }

    /// Takes no more events; the one who claimed them still gets those that are there.
    pub(super) fn close(&self) {
        self.lock().receiver.close();
    }

    /// The next event for the one who claimed them; `None` when none will come any more.
    pub(super) async fn next_claimed(&self) -> Option<WorkerEvent> {
        poll_fn(|context| {
            let mut unhandled = self.lock();
            match unhandled.next.take() {
                Some(event) => Poll::Ready(Some(event)),
                None => unhandled.receiver.poll_recv(context),
            }
        })
        .await
    }

    fn lock(&self) -> MutexGuard<'_, Unhandled> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
