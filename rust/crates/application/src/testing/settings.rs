//! Settings of users in memory.

use std::collections::HashMap;
use std::hash::Hash;
use std::sync::Mutex;

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, UserId};
use fdash_json::{Json, from_integer};

use super::recording::lock;
use crate::ports::UserSettingsRepository;
use crate::{Revisioned, SettingsDocument};

/// The refusal of a change that was based on another revision than the `current` one.
pub(super) fn changed_elsewhere(current: u64) -> DomainError {
    let current = from_integer(i64::try_from(current).unwrap_or(i64::MAX));
    let message = "The data was changed elsewhere; reload and try again";
    DomainError::new(DomainErrorCode::Conflict, message)
        .with_details([("currentRevision", Json::Number(current))])
}

/// Documents of settings by their owner, with revisions like the JSON files (ADR-0019).
#[derive(Debug)]
pub(super) struct SettingsMap<K>(Mutex<HashMap<K, Revisioned<SettingsDocument>>>);

impl<K> Default for SettingsMap<K> {
    fn default() -> Self {
        Self(Mutex::default())
    }
}

impl<K: Eq + Hash + Clone> SettingsMap<K> {
    pub(super) fn get(&self, key: &K) -> Revisioned<SettingsDocument> {
        lock(&self.0).get(key).cloned().unwrap_or_default()
    }

    pub(super) fn save(
        &self,
        key: &K,
        value: SettingsDocument,
        base_revision: u64,
    ) -> Result<Revisioned<SettingsDocument>, DomainError> {
        let mut settings = lock(&self.0);
        let stored = settings.entry(key.clone()).or_default();
        if stored.revision != base_revision {
            return Err(changed_elsewhere(stored.revision));
        }
        let revision = stored.revision + 1;
        *stored = Revisioned { value, revision };
        Ok(stored.clone())
    }
}

#[derive(Debug, Default)]
pub struct InMemoryUserSettingsRepository(SettingsMap<UserId>);

#[async_trait]
impl UserSettingsRepository for InMemoryUserSettingsRepository {
    async fn get(&self, user_id: &UserId) -> Result<Revisioned<SettingsDocument>, DomainError> {
        Ok(self.0.get(user_id))
    }

    async fn save(
        &self,
        user_id: &UserId,
        settings: SettingsDocument,
        base_revision: u64,
    ) -> Result<Revisioned<SettingsDocument>, DomainError> {
        self.0.save(user_id, settings, base_revision)
    }
}
