//! No counterpart: the credit of the byte streams this side sends. In Node each stream keeps its own.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_application::ports::LinkClosed;
use tokio::sync::{Notify, oneshot};

/// What a stream may still send.
#[derive(Debug)]
pub(super) struct Window {
    state: Mutex<State>,
    closing: Notify,
}

#[derive(Debug)]
struct State {
    credit: u64,
    closed: bool,
    /// The one write that waits.
    waiting: Option<oneshot::Sender<()>>,
}

impl Window {
    fn new(credit: u64) -> Self {
        Self {
            state: Mutex::new(State {
                credit,
                closed: false,
                waiting: None,
            }),
            closing: Notify::new(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn grant(&self, bytes: u64) {
        self.change(|state| state.credit = state.credit.saturating_add(bytes));
    }

    /// Nobody reads the stream any more: a write fails, now or later.
    pub(super) fn close(&self) {
        self.change(|state| state.closed = true);
        self.closing.notify_waiters();
    }

    pub(super) async fn closed(&self) {
        // It hears of a close from here on.
        let closing = self.closing.notified();
        if !self.lock().closed {
            closing.await;
        }
    }

    fn change(&self, change: impl FnOnce(&mut State)) {
        let mut state = self.lock();
        change(&mut state);
        if let Some(waiting) = state.waiting.take() {
            // The write may have been given up.
            let _given_up = waiting.send(());
        }
    }

    /// Takes the credit for `bytes`, or answers what to wait for before asking again.
    fn take(&self, bytes: usize) -> Result<Option<oneshot::Receiver<()>>, LinkClosed> {
        let mut state = self.lock();
        if state.closed {
            return Err(LinkClosed);
        }
        let bytes = u64::try_from(bytes).unwrap_or(u64::MAX);
        if let Some(left) = state.credit.checked_sub(bytes) {
            state.credit = left;
            return Ok(None);
        }
        let (waiting, change) = oneshot::channel();
        state.waiting = Some(waiting);
        Ok(Some(change))
    }

    /// Waits until `bytes` may be sent, which then count as sent.
    pub(super) async fn acquire(&self, bytes: usize) -> Result<(), LinkClosed> {
        while let Some(change) = self.take(bytes)? {
            change.await.map_err(|_| LinkClosed)?;
        }
        Ok(())
    }

    pub(super) fn acquire_blocking(&self, bytes: usize) -> Result<(), LinkClosed> {
        while let Some(change) = self.take(bytes)? {
            change.blocking_recv().map_err(|_| LinkClosed)?;
        }
        Ok(())
    }
}

/// The windows of the streams that this side is sending, by id.
#[derive(Debug)]
pub(super) struct Windows {
    /// What a new stream may send.
    credit: u64,
    open: Mutex<Open>,
}

#[derive(Debug, Default)]
struct Open {
    windows: HashMap<u32, Arc<Window>>,
    closed: bool,
}

impl Windows {
    pub(super) fn new(credit: u64) -> Self {
        Self {
            credit,
            open: Mutex::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Open> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn open(self: &Arc<Self>, id: u32) -> OpenWindow {
        let window = Arc::new(Window::new(self.credit));
        let mut open = self.lock();
        if open.closed {
            window.close();
        }
        open.windows.insert(id, Arc::clone(&window));
        OpenWindow {
            id,
            window,
            windows: Arc::clone(self),
        }
    }

    pub(super) fn get(&self, id: u32) -> Option<Arc<Window>> {
        self.lock().windows.get(&id).cloned()
    }

    /// The link is gone: every write fails, now and later.
    pub(super) fn close(&self) {
        let mut open = self.lock();
        open.closed = true;
        for window in open.windows.values() {
            window.close();
        }
    }
}

/// The window of an open stream, which is forgotten with it.
#[derive(Debug)]
pub(super) struct OpenWindow {
    id: u32,
    window: Arc<Window>,
    windows: Arc<Windows>,
}

impl std::ops::Deref for OpenWindow {
    type Target = Window;

    fn deref(&self) -> &Window {
        &self.window
    }
}

impl Drop for OpenWindow {
    fn drop(&mut self) {
        self.windows.lock().windows.remove(&self.id);
    }
}
