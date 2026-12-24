//! Counterpart of the worker's `listener` in `packages/application/src/jobs/job-coordinator.ts`.

use std::collections::VecDeque;
use std::future::poll_fn;
use std::pin::pin;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::task::{Context, Poll, Waker};

use tokio::sync::mpsc::UnboundedReceiver;

use super::waiting_lines::WaitingLines;
use crate::ports::{WorkerEvent, WorkerLogLine};

/// What a worker reported and nobody has handled yet. An event leaves it only when it is handled, so a
/// restart that stops the worker finds every one that is left.
pub(super) struct WorkerEvents(Mutex<Unhandled>);

struct Unhandled {
    receiver: UnboundedReceiver<WorkerEvent>,
    /// All but log lines, in order.
    events: VecDeque<WorkerEvent>,
    lines: WaitingLines,
    /// Nothing more comes.
    has_ended: bool,
    /// The task that handles the events in the normal course.
    listener: Option<Waker>,
    is_claimed: bool,
}

/// What is handled in one turn: the log lines first, so all are stored before the end of the worker is handled.
#[derive(Debug)]
pub(super) struct Reported {
    pub(super) lines: Vec<WorkerLogLine>,
    pub(super) event: Option<WorkerEvent>,
}

/// Who handles the events.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Handler {
    Listener,
    /// The restart that has claimed them.
    Claimer,
}

impl WorkerEvents {
    pub(super) fn new(receiver: UnboundedReceiver<WorkerEvent>) -> Self {
        Self(Mutex::new(Unhandled {
            receiver,
            events: VecDeque::new(),
            lines: WaitingLines::default(),
            has_ended: false,
            listener: None,
            is_claimed: false,
        }))
    }

    /// Does `work`, which handles the events, and takes what the worker reports also while it waits for something
    /// else (a turn, the store). Otherwise the lines of a plugin that logs without a pause would pile up in
    /// the channel, where nothing limits them.
    pub(super) async fn collect_during<T>(
        &self,
        handler: Handler,
        work: impl Future<Output = T>,
    ) -> T {
        let mut work = pin!(work);
        poll_fn(|context| {
            // First, because tokio lets a task take only so much at once: during a flood of lines the work, which
            // waits for tokio too, would never get its share.
            let done = work.as_mut().poll(context);
            if done.is_pending() && self.lock().collect(handler, context) {
                context.waker().wake_by_ref();
            }
            done
        })
        .await
    }

    /// Returns when there is something to handle, nothing will come any more, or a restart has claimed the
    /// events. Only inside [`Self::collect_during`], which wakes it.
    pub(super) async fn wait(&self) {
        poll_fn(|_| {
            let unhandled = self.lock();
            if unhandled.is_claimed || unhandled.has_ended || !unhandled.is_empty() {
                Poll::Ready(())
            } else {
                Poll::Pending
            }
        })
        .await;
    }

    /// Nothing at all when none will come any more.
    pub(super) fn take(&self) -> Option<Reported> {
        let mut unhandled = self.lock();
        (!unhandled.is_empty()).then(|| unhandled.take())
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
        let mut unhandled = self.lock();
        unhandled.receiver.close();
        while let Ok(event) = unhandled.receiver.try_recv() {
            unhandled.add(event);
        }
        unhandled.has_ended = true;
    }

    /// The next for the one who claimed them; `None` when none will come any more. Only inside
    /// [`Self::collect_during`].
    pub(super) async fn next_claimed(&self) -> Option<Reported> {
        poll_fn(|_| {
            let mut unhandled = self.lock();
            if !unhandled.is_empty() {
                return Poll::Ready(Some(unhandled.take()));
            }
            if unhandled.has_ended {
                return Poll::Ready(None);
            }
            Poll::Pending
        })
        .await
    }

    fn lock(&self) -> MutexGuard<'_, Unhandled> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Unhandled {
    fn is_empty(&self) -> bool {
        self.events.is_empty() && self.lines.is_empty()
    }

    fn take(&mut self) -> Reported {
        Reported {
            lines: self.lines.take(),
            event: self.events.pop_front(),
        }
    }

    /// Whether anything is new.
    fn collect(&mut self, handler: Handler, context: &mut Context<'_>) -> bool {
        if handler == Handler::Listener {
            if self.is_claimed {
                return false;
            }
            self.listener = Some(context.waker().clone());
        }
        let mut is_new = false;
        while !self.has_ended {
            match self.receiver.poll_recv(context) {
                Poll::Ready(Some(event)) => self.add(event),
                Poll::Ready(None) => self.has_ended = true,
                Poll::Pending => break,
            }
            is_new = true;
        }
        is_new
    }

    fn add(&mut self, event: WorkerEvent) {
        match event {
            WorkerEvent::Log(line) => self.lines.push(line),
            event => self.events.push_back(event),
        }
    }
}
