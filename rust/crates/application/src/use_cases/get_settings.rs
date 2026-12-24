//! Counterpart of `packages/application/src/use-cases/get-settings.ts`.

use fdash_domain::{DomainError, UserIdentity};

use super::not_ported::not_ported;
use crate::{Revisioned, UserSettings};

use_case! {
    /// The caller's personal settings with their revision; defaults at revision 0 when never stored.
    GetSettings
}

impl GetSettings {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
    ) -> Result<Revisioned<UserSettings>, DomainError> {
        not_ported("GetSettings", (&self.deps, identity)).await
    }
}
