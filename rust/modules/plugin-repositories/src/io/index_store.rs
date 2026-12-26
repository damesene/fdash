//! The last index of each plugin repository, in one JSON file.

use std::path::Path;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_adapters::server::stored::{NOT_EMPTY, TEXT, WHOLE, list};
use fdash_adapters::server::{StateDocument, VersionedFormat};
use fdash_adapters::stored_object;
use fdash_application::ports::Logger;
use fdash_contracts::{Contract, PluginIndex, Schema};
use fdash_domain::{DomainError, DomainErrorCode};

use crate::rules::{PluginIndexStore, StoredIndex};
use crate::wire::{plugin_index_from_dto, plugin_index_to_dto};

stored_object! {
    struct StoredRepository {
        required id "id": String = &NOT_EMPTY,
        required url "url": String = &NOT_EMPTY,
        optional etag "etag": String = &TEXT,
        required read_at "readAt": u64 = &WHOLE,
        required index "index": PluginIndex = PluginIndex::SCHEMA,
    }
}

static REPOSITORIES: Schema = list(StoredRepository::SCHEMA);

stored_object! {
    /// The stored shape of `plugins/repositories.json` (ADR-0047).
    struct StoredRepositories {
        required repositories "repositories": Vec<StoredRepository> = &REPOSITORIES,
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "plugin repositories",
    schema: StoredRepositories::SCHEMA,
    current_version: 1,
    migrations: &[],
};

/// [`PluginIndexStore`] in `<config>/plugins/repositories.json`.
#[derive(Debug)]
pub(crate) struct JsonPluginIndexStore {
    file: StateDocument,
    logger: Arc<dyn Logger>,
}

impl JsonPluginIndexStore {
    /// `config_folder` holds `plugins/`.
    pub(crate) fn new(config_folder: &Path, logger: Arc<dyn Logger>) -> Self {
        let path = config_folder.join("plugins").join("repositories.json");
        let file = StateDocument::new(path, &FORMAT);
        Self { file, logger }
    }
}

#[async_trait]
impl PluginIndexStore for JsonPluginIndexStore {
    async fn load(&self) -> Vec<StoredIndex> {
        let loaded = self.file.load::<StoredRepositories>().await;
        let loaded = loaded.map(|stored| stored.map(|stored| stored.repositories));
        let stored = loaded.unwrap_or_else(|reason| {
            let message = "The stored indexes of plugin repositories are unreadable";
            self.logger.warn(message, [("reason", reason.into())]);
            None
        });
        let stored = stored.unwrap_or_default().into_iter();
        stored.map(from_stored).collect()
    }

    async fn save(&self, indexes: Vec<StoredIndex>) -> Result<(), DomainError> {
        let repositories = indexes.iter().map(to_stored).collect();
        let saved = self.file.save(StoredRepositories { repositories }).await;
        saved.map_err(|reason| {
            let message = "The index of a plugin repository could not be saved";
            DomainError::new(DomainErrorCode::IoError, message)
                .with_details([("reason", reason.into())])
        })
    }
}

fn from_stored(stored: StoredRepository) -> StoredIndex {
    StoredIndex {
        repository: stored.id,
        url: stored.url,
        etag: stored.etag,
        read_at: i64::try_from(stored.read_at).unwrap_or(i64::MAX),
        index: plugin_index_from_dto(stored.index),
    }
}

fn to_stored(index: &StoredIndex) -> StoredRepository {
    StoredRepository {
        id: index.repository.clone(),
        url: index.url.clone(),
        etag: index.etag.clone(),
        read_at: u64::try_from(index.read_at).unwrap_or(0),
        index: plugin_index_to_dto(&index.index),
    }
}
