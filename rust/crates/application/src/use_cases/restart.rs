//! Counterpart of `packages/application/src/use-cases/restart.ts`.

use fdash_domain::{DomainError, UserIdentity};

use super::not_ported::not_ported;
use crate::{RestartMode, RestartView};

use_case! {
    /// The restart state (brief 11.11): idle, scheduled after jobs, or restarting.
    GetRestartState
}

impl GetRestartState {
    pub async fn execute(&self, identity: &UserIdentity) -> Result<RestartView, DomainError> {
        not_ported("GetRestartState", (&self.deps, identity)).await
    }
}

use_case! {
    /// Restarts the application (brief 8.4): `Now` interrupts running jobs (resumable afterwards),
    /// `AfterJobs` holds queued jobs and restarts when the running ones have finished.
    RequestRestart
}

impl RequestRestart {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        mode: RestartMode,
    ) -> Result<RestartView, DomainError> {
        not_ported("RequestRestart", (&self.deps, identity, mode)).await
    }
}

use_case! {
    /// Cancels a scheduled restart; queued jobs start normally again.
    CancelRestart
}

impl CancelRestart {
    pub async fn execute(&self, identity: &UserIdentity) -> Result<RestartView, DomainError> {
        not_ported("CancelRestart", (&self.deps, identity)).await
    }
}
