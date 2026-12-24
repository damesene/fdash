//! Counterpart of `packages/application/src/use-cases/restart.ts`.

use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};

use super::UseCaseDeps;
use crate::ports::{AccessAction, AccessResource};
use crate::{RestartControl, RestartMode, RestartView};

impl UseCaseDeps {
    /// The controlled restart with the access policy's consent; `UNSUPPORTED` in a core embedded
    /// without a lifecycle.
    async fn restart_control(
        &self,
        identity: &UserIdentity,
        action: AccessAction,
    ) -> Result<&dyn RestartControl, DomainError> {
        let resource = AccessResource::System;
        self.access.check(identity, action, resource).await?;
        self.restart.as_deref().ok_or_else(|| {
            let message = "This fdash cannot restart itself";
            DomainError::new(DomainErrorCode::Unsupported, message)
        })
    }
}

use_case! {
    /// The restart state (brief 11.11): idle, scheduled after jobs, or restarting.
    GetRestartState
}

impl GetRestartState {
    pub async fn execute(&self, identity: &UserIdentity) -> Result<RestartView, DomainError> {
        let control = self.deps.restart_control(identity, AccessAction::Read);
        Ok(control.await?.view())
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
        let control = self.deps.restart_control(identity, AccessAction::Manage);
        control.await?.request(mode).await
    }
}

use_case! {
    /// Cancels a scheduled restart; queued jobs start normally again.
    CancelRestart
}

impl CancelRestart {
    pub async fn execute(&self, identity: &UserIdentity) -> Result<RestartView, DomainError> {
        let control = self.deps.restart_control(identity, AccessAction::Manage);
        control.await?.cancel().await
    }
}
