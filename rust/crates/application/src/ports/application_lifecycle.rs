//! Counterpart of `packages/application/src/ports/application-lifecycle.ts`.

use std::fmt;

use async_trait::async_trait;

/// Process-level lifecycle of the application. The server implements a restart as a controlled exit
/// with the restart exit code, and relies on the container's restart policy
/// (`restart: unless-stopped`) to start it again; a desktop shell restarts in its own way (brief 8.4).
#[async_trait]
pub trait ApplicationLifecycle: fmt::Debug + Send + Sync {
    /// Identifies this start of the application. Clients compare it after reconnecting and reload when
    /// it changed, so they pick up plugins applied at startup.
    fn start_id(&self) -> &str;

    /// Restarts the application. Called once, by the restart coordinator, after jobs were interrupted
    /// or have finished. Returns when shutdown has begun; the process may end before anything after it
    /// runs.
    async fn restart(&self);
}
