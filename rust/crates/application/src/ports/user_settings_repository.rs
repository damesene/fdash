//! Port: stores the personal settings of users.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, UserId};

use crate::{Revisioned, SettingsDocument};

/// Personal settings per user.
///
/// Promises: `get` answers an empty document at revision 0 for a user without stored settings; `save` stores
/// atomically (`IO_ERROR` when that fails). Values are checked against the contract at the boundary; stored files
/// are checked when read (an invalid file is an `IO_ERROR` naming the file, never silently replaced).
#[async_trait]
pub trait UserSettingsRepository: fmt::Debug + Send + Sync {
    async fn get(&self, user_id: &UserId) -> Result<Revisioned<SettingsDocument>, DomainError>;

    /// Replaces the document when the stored revision is `base_revision`, the one it was made from; otherwise
    /// `CONFLICT` with `details.currentRevision`, and nothing is written.
    async fn save(
        &self,
        user_id: &UserId,
        settings: SettingsDocument,
        base_revision: u64,
    ) -> Result<Revisioned<SettingsDocument>, DomainError>;
}
