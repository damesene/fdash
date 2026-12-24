//! Counterpart of `packages/application/src/ports/cancellation-signal.ts`: `AbortController` and
//! `AbortSignal`, which Rust does not have.

use std::future;
use std::sync::Arc;

use tokio::sync::watch;

/// Asks for something to stop. Copies ask through the same signal.
#[derive(Debug, Clone)]
pub struct CancelSource(Arc<watch::Sender<bool>>);

impl CancelSource {
    pub fn new() -> Self {
        Self(Arc::new(watch::Sender::new(false)))
    }

    /// Cancels, once and for all.
    pub fn cancel(&self) {
        self.0.send_replace(true);
    }

    pub fn signal(&self) -> CancelSignal {
        CancelSignal(self.0.subscribe())
    }

    /// Cancels when the answer is dropped: a request whose browser went away ends by being dropped.
    pub fn cancel_on_drop(&self) -> CancelOnDrop {
        CancelOnDrop(self.clone())
    }
}

impl Default for CancelSource {
    fn default() -> Self {
        Self::new()
    }
}

#[must_use = "dropping it cancels"]
#[derive(Debug)]
pub struct CancelOnDrop(CancelSource);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

/// Tells that a [`CancelSource`] was cancelled. Blocking code looks at it between its steps, async
/// code can wait for it.
#[derive(Debug, Clone)]
pub struct CancelSignal(watch::Receiver<bool>);

impl CancelSignal {
    pub fn is_cancelled(&self) -> bool {
        *self.0.borrow()
    }

    /// Returns once it is cancelled; never when its source is gone without that.
    pub async fn cancelled(&self) {
        let mut receiver = self.0.clone();
        if receiver.wait_for(|cancelled| *cancelled).await.is_err() {
            future::pending::<()>().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use futures_util::FutureExt as _;

    use super::CancelSource;

    #[test]
    fn a_signal_tells_of_the_cancel_before_and_after_it() {
        let source = CancelSource::new();
        let signal = source.signal();
        assert!(!signal.is_cancelled());
        assert_eq!(signal.cancelled().now_or_never(), None);
        source.clone().cancel();
        assert!(signal.is_cancelled());
        assert_eq!(source.signal().cancelled().now_or_never(), Some(()));
    }

    #[test]
    fn a_dropped_source_does_not_cancel_but_a_dropped_guard_does() {
        let signal = CancelSource::new().signal();
        assert!(!signal.is_cancelled());
        assert_eq!(signal.cancelled().now_or_never(), None);

        let source = CancelSource::new();
        drop(source.cancel_on_drop());
        assert!(source.signal().is_cancelled());
    }
}
