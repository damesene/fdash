//! The stored choices about plugins, as the plugin manager last read or wrote them.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_domain::DomainError;

use crate::Revisioned;
use crate::ports::{PluginStateRecord, PluginStateRepository};

/// The stored choices about plugins, as they were read or written last. Only one change at a time may
/// run: each is based on the revision before it.
#[derive(Debug)]
pub(super) struct StateRecords {
    repository: Arc<dyn PluginStateRepository>,
    stored: Mutex<Revisioned<Vec<PluginStateRecord>>>,
}

impl StateRecords {
    pub(super) fn new(repository: Arc<dyn PluginStateRepository>) -> Self {
        let stored = Mutex::default();
        Self { repository, stored }
    }

    pub(super) async fn load(&self) -> Result<(), DomainError> {
        let stored = self.repository.load().await?;
        *self.stored() = stored;
        Ok(())
    }

    pub(super) fn of(&self, plugin_id: &str) -> Option<PluginStateRecord> {
        let stored = self.stored();
        let mut records = stored.value.iter();
        records.find(|record| record.id == plugin_id).cloned()
    }

    pub(super) fn all(&self) -> Vec<PluginStateRecord> {
        self.stored().value.clone()
    }

    /// Stores `record` in place of the plugin's earlier one.
    pub(super) async fn put(&self, record: PluginStateRecord) -> Result<(), DomainError> {
        let mut records = self.all();
        records.retain(|existing| existing.id != record.id);
        records.push(record);
        records.sort_by(|a, b| a.id.cmp(&b.id));
        self.replace(records).await
    }

    pub(super) async fn remove(&self, plugin_id: &str) -> Result<(), DomainError> {
        let mut records = self.all();
        let before = records.len();
        records.retain(|record| record.id != plugin_id);
        if records.len() == before {
            return Ok(());
        }
        self.replace(records).await
    }

    async fn replace(&self, records: Vec<PluginStateRecord>) -> Result<(), DomainError> {
        let revision = self.stored().revision;
        let saved = self.repository.replace(records, revision).await?;
        *self.stored() = saved;
        Ok(())
    }

    fn stored(&self) -> MutexGuard<'_, Revisioned<Vec<PluginStateRecord>>> {
        self.stored.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
