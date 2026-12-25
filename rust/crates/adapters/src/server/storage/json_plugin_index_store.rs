//! The last index of each plugin repository, in one JSON file.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::ports::{Logger, PluginIndexStore, StoredIndex};
use fdash_contracts::{Contract, PluginIndex, Schema};
use fdash_core_api::wire::{plugin_index_from_dto, plugin_index_to_dto};
use fdash_domain::{DomainError, DomainErrorCode};

use super::state_file::{StateFile, StateFiles};
use super::stored::{NOT_EMPTY, TEXT, WHOLE, list};
use super::versioned_format::VersionedFormat;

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
pub struct JsonPluginIndexStore {
    path: PathBuf,
    files: StateFiles,
    logger: Arc<dyn Logger>,
}

impl JsonPluginIndexStore {
    /// `config_folder` holds `plugins/`.
    pub fn new(config_folder: &Path, logger: Arc<dyn Logger>) -> Self {
        Self {
            path: config_folder.join("plugins").join("repositories.json"),
            files: StateFiles::default(),
            logger,
        }
    }
}

#[async_trait]
impl PluginIndexStore for JsonPluginIndexStore {
    async fn load(&self) -> Vec<StoredIndex> {
        let load = |file: &StateFile| Ok(load(file));
        let loaded = self.files.read(self.path.clone(), load).await;
        let loaded = loaded.unwrap_or_else(|error| Err(error.message));
        loaded.unwrap_or_else(|reason| {
            let message = "The stored indexes of plugin repositories are unreadable";
            self.logger.warn(message, [("reason", reason.into())]);
            Vec::new()
        })
    }

    async fn save(&self, indexes: Vec<StoredIndex>) -> Result<(), DomainError> {
        let save = move |file: &StateFile| {
            let repositories = indexes.iter().map(to_stored).collect();
            let stored = StoredRepositories { repositories };
            file.write(&FORMAT.encode(&stored)).map_err(|reason| {
                let message = "The index of a plugin repository could not be saved";
                DomainError::new(DomainErrorCode::IoError, message)
                    .with_details([("reason", reason.into())])
            })
        };
        self.files.change(self.path.clone(), save).await
    }
}

fn load(file: &StateFile) -> Result<Vec<StoredIndex>, String> {
    let Some(raw) = file.read()? else {
        return Ok(Vec::new());
    };
    let stored: StoredRepositories = FORMAT.decode(raw)?;
    Ok(stored.repositories.into_iter().map(from_stored).collect())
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
