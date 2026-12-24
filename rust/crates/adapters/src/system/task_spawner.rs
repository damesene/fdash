//! No counterpart: a promise nobody waits for runs by itself in JavaScript (ADR-0040).

use std::pin::Pin;
use std::sync::Arc;

use fdash_application::ports::{Logger, TaskSpawner};
use tokio::runtime::Handle;

use super::in_process_event_bus::panic_text;

/// Runs background work on the server's runtime. A task that panics is logged and ends alone.
#[derive(Debug, Clone)]
pub struct TokioTaskSpawner {
    runtime: Handle,
    logger: Arc<dyn Logger>,
}

impl TokioTaskSpawner {
    pub fn new(runtime: Handle, logger: Arc<dyn Logger>) -> Self {
        Self { runtime, logger }
    }
}

impl TaskSpawner for TokioTaskSpawner {
    fn spawn(&self, task: Pin<Box<dyn Future<Output = ()> + Send>>) {
        let running = self.runtime.spawn(task);
        let logger = Arc::clone(&self.logger);
        self.runtime.spawn(async move {
            if let Err(error) = running.await
                && error.is_panic()
            {
                let text = panic_text(error.into_panic().as_ref());
                logger.error("Background task failed", [("error", text.into())]);
            }
        });
    }
}
