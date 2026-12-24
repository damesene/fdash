//! Counterpart of `packages/application/src/ports/user-settings-repository.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, UserId};

use crate::{Revisioned, UserSettings, UserSettingsPatch};

/// Personal settings per user.
///
/// Promises: `get` returns defaults for a user without stored settings; `update` merges the patch
/// into the stored settings and stores the result atomically (`IO_ERROR` when that fails). The patch is
/// validated against the contract at the boundary; stored files are validated when read (an invalid
/// file is an `IO_ERROR` naming the file, never silently replaced).
#[async_trait]
pub trait UserSettingsRepository: fmt::Debug + Send + Sync {
    async fn get(&self, user_id: &UserId) -> Result<Revisioned<UserSettings>, DomainError>;

    /// Applies `patch` when the stored revision is `base_revision`; otherwise `CONFLICT`.
    async fn update(
        &self,
        user_id: &UserId,
        patch: &UserSettingsPatch,
        base_revision: u64,
    ) -> Result<Revisioned<UserSettings>, DomainError>;
}
