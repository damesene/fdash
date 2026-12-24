//! Counterpart of `in-memory-settings-repositories.ts`.

use std::collections::HashMap;
use std::sync::Mutex;

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, UserId};
use fdash_json::{Json, from_integer};

use super::recording::lock;
use crate::ports::UserSettingsRepository;
use crate::{Revisioned, UserSettings, UserSettingsPatch};

/// The refusal of a change that was based on another revision than the `current` one.
pub(super) fn changed_elsewhere(current: u64) -> DomainError {
    let current = from_integer(i64::try_from(current).unwrap_or(i64::MAX));
    let message = "The data was changed elsewhere; reload and try again";
    DomainError::new(DomainErrorCode::Conflict, message)
        .with_details([("currentRevision", Json::Number(current))])
}

#[derive(Debug, Default)]
pub struct InMemoryUserSettingsRepository {
    settings: Mutex<HashMap<UserId, Revisioned<UserSettings>>>,
}

#[async_trait]
impl UserSettingsRepository for InMemoryUserSettingsRepository {
    async fn get(&self, user_id: &UserId) -> Result<Revisioned<UserSettings>, DomainError> {
        let settings = lock(&self.settings);
        Ok(settings.get(user_id).cloned().unwrap_or_default())
    }

    async fn update(
        &self,
        user_id: &UserId,
        patch: &UserSettingsPatch,
        base_revision: u64,
    ) -> Result<Revisioned<UserSettings>, DomainError> {
        let mut settings = lock(&self.settings);
        let stored = settings.entry(user_id.clone()).or_default();
        if stored.revision != base_revision {
            return Err(changed_elsewhere(stored.revision));
        }
        stored.value = std::mem::take(&mut stored.value).with(patch);
        stored.revision += 1;
        Ok(stored.clone())
    }
}
