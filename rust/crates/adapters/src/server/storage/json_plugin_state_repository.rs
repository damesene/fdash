//! The stored state of the plugins, in one JSON file.

use std::path::{Path, PathBuf};

use async_trait::async_trait;
use fdash_application::Revisioned;
use fdash_application::ports::{DisabledBy, PluginStateRecord, PluginStateRepository};
use fdash_contracts::{Contract, Schema};
use fdash_domain::{DomainError, DomainErrorCode};

use super::revision_conflict;
use super::state_file::{StateFile, StateFiles};
use super::stored::{NOT_EMPTY, Named, POSITIVE, StoredName, TEXT, WHOLE};
use super::versioned_format::{Migration, VersionedFormat};

stored_names!(DisabledBy);

stored_object! {
    struct StoredPlugin {
        required id "id": String = &NOT_EMPTY,
        required enabled "enabled": bool = &Schema::Bool,
        required crash_count "crashCount": u64 = &WHOLE,
        optional disabled_by "disabledBy": Named<DisabledBy> = DisabledBy::SCHEMA,
        optional reason "reason": String = &TEXT,
        optional installed_version "installedVersion": String = &NOT_EMPTY,
        optional repository "repository": String = &NOT_EMPTY,
    }
}

stored_object! {
    /// The stored shape of `plugins/state.json` (brief 10.2, ADR-0018, ADR-0019).
    struct StoredPluginState {
        required revision "revision": u64 = &POSITIVE,
        required plugins "plugins": Vec<StoredPlugin> = &Schema::List {
            item: StoredPlugin::SCHEMA,
            checks: &[],
        },
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "plugin state",
    schema: StoredPluginState::SCHEMA,
    current_version: 2,
    // Version 1 did not say where a plugin came from, which was always an upload.
    migrations: &[Migration {
        from: 1,
        migrate: |document| document,
    }],
};

type Records = Revisioned<Vec<PluginStateRecord>>;

/// Global plugin state as one JSON file (`<config>/plugins/state.json`), written atomically by the
/// server only (principle 5). Writes run one after another; an invalid file is an `IO_ERROR` naming
/// it and is never replaced.
#[derive(Debug)]
pub struct JsonPluginStateRepository {
    path: PathBuf,
    files: StateFiles,
}

impl JsonPluginStateRepository {
    /// `config_folder` holds `plugins/`.
    pub fn new(config_folder: &Path) -> Self {
        Self {
            path: config_folder.join("plugins").join("state.json"),
            files: StateFiles::default(),
        }
    }
}

#[async_trait]
impl PluginStateRepository for JsonPluginStateRepository {
    async fn load(&self) -> Result<Records, DomainError> {
        self.files.read(self.path.clone(), load).await
    }

    async fn replace(
        &self,
        records: Vec<PluginStateRecord>,
        base_revision: u64,
    ) -> Result<Records, DomainError> {
        let replace = move |file: &StateFile| {
            let revision = load(file)?.revision;
            if revision != base_revision {
                let message = "The plugin state changed elsewhere; reload and try again";
                return Err(revision_conflict(message, revision));
            }
            let next = Revisioned {
                value: records,
                revision: base_revision + 1,
            };
            let stored = StoredPluginState {
                revision: next.revision,
                plugins: next.value.iter().map(to_stored).collect(),
            };
            file.write(&FORMAT.encode(&stored)).map_err(|reason| {
                let message = "The plugin state could not be saved";
                DomainError::new(DomainErrorCode::IoError, message)
                    .with_details([("reason", reason.into())])
            })?;
            Ok(next)
        };
        self.files.change(self.path.clone(), replace).await
    }
}

fn load(file: &StateFile) -> Result<Records, DomainError> {
    let invalid = |reason: String| {
        DomainError::new(
            DomainErrorCode::IoError,
            "Stored plugin state is unreadable",
        )
        .with_details([
            ("file", "plugins/state.json".into()),
            ("reason", reason.into()),
        ])
    };
    let Some(raw) = file.read().map_err(invalid)? else {
        return Ok(Records::default());
    };
    let stored: StoredPluginState = FORMAT.decode(raw).map_err(invalid)?;
    Ok(Revisioned {
        value: stored.plugins.into_iter().map(from_stored).collect(),
        revision: stored.revision,
    })
}

fn from_stored(stored: StoredPlugin) -> PluginStateRecord {
    PluginStateRecord {
        id: stored.id,
        enabled: stored.enabled,
        disabled_by: stored.disabled_by.map(|Named(by)| by),
        reason: stored.reason,
        crash_count: u32::try_from(stored.crash_count).unwrap_or(u32::MAX),
        installed_version: stored.installed_version,
        repository: stored.repository,
    }
}

fn to_stored(record: &PluginStateRecord) -> StoredPlugin {
    StoredPlugin {
        id: record.id.clone(),
        enabled: record.enabled,
        disabled_by: record.disabled_by.map(Named),
        reason: record.reason.clone(),
        crash_count: record.crash_count.into(),
        installed_version: record.installed_version.clone(),
        repository: record.repository.clone(),
    }
}
