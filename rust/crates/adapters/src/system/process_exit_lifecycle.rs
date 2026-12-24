//! Counterpart of `packages/adapters-node/src/system/process-exit-lifecycle.ts`.

use std::fmt;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use async_trait::async_trait;
use fdash_application::ports::{ApplicationLifecycle, Logger, error_field};
use fdash_domain::DomainError;

/// Exit code that means "restart me" (`EX_TEMPFAIL`). In Docker the restart policy
/// `restart: unless-stopped` starts the container again (brief 8.4, 13).
pub const RESTART_EXIT_CODE: u8 = 75;

/// The shutdown of the server: closes the HTTP server and the database.
pub type Shutdown = Pin<Box<dyn Future<Output = Result<(), DomainError>> + Send>>;

/// Restart of the server: runs the shutdown hook, then ends the process with
/// [`RESTART_EXIT_CODE`]. A second call while shutting down is ignored.
pub struct ProcessExitLifecycle {
    start_id: String,
    shutdown: Box<dyn Fn() -> Shutdown + Send + Sync>,
    exit: Box<dyn Fn(u8) + Send + Sync>,
    logger: Arc<dyn Logger>,
    restarting: AtomicBool,
}

impl ProcessExitLifecycle {
    /// `exit` tells `main` the code to end with.
    pub fn new(
        start_id: String,
        shutdown: impl Fn() -> Shutdown + Send + Sync + 'static,
        exit: impl Fn(u8) + Send + Sync + 'static,
        logger: Arc<dyn Logger>,
    ) -> Self {
        Self {
            start_id,
            shutdown: Box::new(shutdown),
            exit: Box::new(exit),
            logger,
            restarting: AtomicBool::new(false),
        }
    }
}

#[async_trait]
impl ApplicationLifecycle for ProcessExitLifecycle {
    fn start_id(&self) -> &str {
        &self.start_id
    }

    async fn restart(&self) {
        if self.restarting.swap(true, Ordering::SeqCst) {
            return;
        }
        let code = [("exitCode", u32::from(RESTART_EXIT_CODE).into())];
        self.logger.info("Restarting fdash", code);
        if let Err(error) = (self.shutdown)().await {
            let fields = [("error", error_field(&error))];
            self.logger.error("Shutdown before restart failed", fields);
        }
        (self.exit)(RESTART_EXIT_CODE);
    }
}

impl fmt::Debug for ProcessExitLifecycle {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "ProcessExitLifecycle({})", self.start_id)
    }
}
