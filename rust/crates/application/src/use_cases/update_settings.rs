//! Changes the caller's personal settings.

use fdash_domain::{DomainError, UserIdentity};

use crate::ports::AccessAction;
use crate::{CoreEvent, Revisioned, SettingsChange, SettingsDocument};

use_case! {
    /// Changes some of the caller's settings, of one set or of Everywhere (ADR-0053), based on the revision the client saw (ADR-0019): when
    /// the stored settings changed meanwhile the result is `CONFLICT` with `details.currentRevision`,
    /// and nothing is written. A change is announced as `settings.changed` to the user's other
    /// clients.
    UpdateSettings
}

impl UpdateSettings {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        change: SettingsChange,
        base_revision: u64,
    ) -> Result<Revisioned<SettingsDocument>, DomainError> {
        let deps = &self.deps;
        deps.check_own(identity, AccessAction::Write).await?;
        let settings = &deps.settings;
        let current = settings.get(&identity.id).await?.value;
        let next = current.changed(change, &deps.settings_defaults);
        // Refused when `current` is not of that revision: a client knows no later one than the stored.
        let updated = settings.save(&identity.id, next, base_revision).await?;
        deps.events.publish(CoreEvent::SettingsChanged {
            user_id: identity.id.clone(),
            revision: updated.revision,
        });
        Ok(updated)
    }
}
