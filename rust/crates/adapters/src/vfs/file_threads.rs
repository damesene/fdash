//! No counterpart: Node's file calls are asynchronous by themselves (ADR-0040, 1).

use std::sync::Arc;

use fdash_domain::DomainError;
use tokio::sync::Semaphore;

use crate::system::run_blocking;

/// Threads for the file calls of the server. A disk that hangs keeps those it was given, so each root
/// has a limit of its own and never holds up another one.
#[derive(Debug)]
pub(super) struct FileThreads(Arc<Semaphore>);

impl FileThreads {
    const PER_ROOT: usize = 16;

    pub(super) fn new() -> Self {
        Self(Arc::new(Semaphore::new(Self::PER_ROOT)))
    }

    /// Runs `work` once a thread is free for it. It must wait for nothing but the disk: whoever waits for
    /// a client here takes the thread from every other request.
    pub(super) async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> Result<T, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        // Never closed, so a permit always comes.
        let permit = Arc::clone(&self.0).acquire_owned().await;
        run_blocking(move || {
            let _permit = permit;
            work()
        })
        .await
    }
}
