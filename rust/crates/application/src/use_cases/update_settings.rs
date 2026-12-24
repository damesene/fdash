//! Counterpart of `packages/application/src/use-cases/update-settings.ts`.

use fdash_domain::{DomainError, UserIdentity};

use super::not_ported::not_ported;
use crate::{Revisioned, UserSettings, UserSettingsPatch};

use_case! {
    /// Changes some of the caller's settings, based on the revision the client saw (ADR-0019): when
    /// the stored settings changed meanwhile the result is `CONFLICT` with `details.currentRevision`,
    /// and nothing is written. A change is announced as `settings.changed` to the user's other
    /// clients.
    UpdateSettings
}

impl UpdateSettings {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        patch: &UserSettingsPatch,
        base_revision: u64,
    ) -> Result<Revisioned<UserSettings>, DomainError> {
        let inputs = (&self.deps, identity, patch, base_revision);
        not_ported("UpdateSettings", inputs).await
    }
}
