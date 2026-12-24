//! Counterpart of `packages/application/src/use-cases/get-settings.ts`.

use fdash_domain::{DomainError, UserIdentity};

use super::UseCaseDeps;
use crate::ports::{AccessAction, AccessResource};
use crate::{Revisioned, UserSettings};

impl UseCaseDeps {
    /// Asks the access policy for `action` on the caller's own settings and data.
    pub(super) async fn check_own(
        &self,
        identity: &UserIdentity,
        action: AccessAction,
    ) -> Result<(), DomainError> {
        let resource = AccessResource::Settings(identity.id.clone());
        self.access.check(identity, action, resource).await
    }
}

use_case! {
    /// The caller's personal settings with their revision; defaults at revision 0 when never stored.
    GetSettings
}

impl GetSettings {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
    ) -> Result<Revisioned<UserSettings>, DomainError> {
        let deps = &self.deps;
        deps.check_own(identity, AccessAction::Read).await?;
        deps.settings.get(&identity.id).await
    }
}
