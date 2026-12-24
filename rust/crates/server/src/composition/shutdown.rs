//! Counterpart of `shutdown` in `apps/server/src/composition/start-core.ts`: the end of a core.

use std::fmt;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;

use fdash_adapters::renditions::FsRenditionCache;
use fdash_adapters::server::SqliteDatabase;
use fdash_application::RestartJobs as _;
use fdash_application::ports::Logger;
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::future::{BoxFuture, join, join_all};
use tokio::sync::OnceCell;
use tokio::task::JoinSet;
use tokio::time::timeout;

use super::core::Core;

/// How long requests that still run may take to end. Longer ones, such as a download of a large file, are
/// cut off: the service manager that stops fdash does not wait for them either (Docker: 10 s).
const TRANSPORT_GRACE: Duration = Duration::from_secs(5);

/// Closes a transport and answers when its last request has ended.
pub(crate) type CloseTransport = Box<dyn FnOnce() -> BoxFuture<'static, ()> + Send>;

/// Ends a core once, whoever asks: a signal, a restart or a failed start.
pub(super) struct Shutdown {
    database: Arc<SqliteDatabase>,
    rendition_cache: Arc<FsRenditionCache>,
    logger: Arc<dyn Logger>,
    /// Given when the core is wired; what asks for a restart is wired into it.
    core: OnceLock<Arc<Core>>,
    transports: Mutex<Vec<CloseTransport>>,
    timers: Mutex<JoinSet<()>>,
    done: OnceCell<Result<(), DomainError>>,
}

impl Shutdown {
    pub(super) fn new(
        database: Arc<SqliteDatabase>,
        rendition_cache: Arc<FsRenditionCache>,
        logger: Arc<dyn Logger>,
    ) -> Self {
        Self {
            database,
            rendition_cache,
            logger,
            core: OnceLock::new(),
            transports: Mutex::default(),
            timers: Mutex::default(),
            done: OnceCell::new(),
        }
    }

    pub(super) fn connect(&self, core: Arc<Core>) {
        self.core.get_or_init(|| core);
    }

    pub(super) fn end_timers(&self, timers: JoinSet<()>) {
        *self.timers.lock().unwrap_or_else(PoisonError::into_inner) = timers;
    }

    pub(super) fn end_transport(&self, close: CloseTransport) {
        let transports = self.transports.lock();
        transports
            .unwrap_or_else(PoisonError::into_inner)
            .push(close);
    }

    /// Ends the core. Later calls wait for the first one and answer the same.
    pub(super) async fn run(&self) -> Result<(), DomainError> {
        self.done.get_or_init(|| self.end()).await.clone()
    }

    async fn end(&self) -> Result<(), DomainError> {
        self.end_timers(JoinSet::new());
        if let Some(core) = self.core.get() {
            // Running jobs stop first, also for a plain `docker stop`: their last steps are saved while
            // the database is open, and no queued job starts any more.
            core.coordinator.hold_queued(true).await;
            core.coordinator.interrupt_running().await;
            let plugins = async {
                core.mounts.dispose().await;
                core.plugin_hosts.stop_all().await;
            };
            join(self.close_transports(), plugins).await;
        }
        self.close_stores().await
    }

    async fn close_transports(&self) {
        let transports = self.transports.lock();
        let transports = std::mem::take(&mut *transports.unwrap_or_else(PoisonError::into_inner));
        let closing = join_all(transports.into_iter().map(|close| close()));
        if timeout(TRANSPORT_GRACE, closing).await.is_err() {
            let message = "Requests were cut off by the shutdown";
            self.logger.warn(message, []);
        }
    }

    /// Closing waits for the disk.
    async fn close_stores(&self) -> Result<(), DomainError> {
        let (database, cache) = (
            Arc::clone(&self.database),
            Arc::clone(&self.rendition_cache),
        );
        let closed = tokio::task::spawn_blocking(move || {
            database.close();
            cache.close();
        });
        closed.await.map_err(|error| {
            DomainError::new(
                DomainErrorCode::IoError,
                format!("The stores did not close: {error}"),
            )
        })
    }
}

impl fmt::Debug for Shutdown {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Shutdown")
    }
}
