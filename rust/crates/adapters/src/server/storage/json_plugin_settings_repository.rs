//! The settings of plugins, a JSON file for each.

use std::path::{Path, PathBuf};

use async_trait::async_trait;
use fdash_application::ports::PluginSettingsRepository;
use fdash_application::{Revisioned, SettingsDocument};
use fdash_contracts::{Contract, Schema};
use fdash_domain::{DomainError, DomainErrorCode, PluginId};
use fdash_json::{Json, JsonObject, Record};

use super::revision_conflict;
use super::state_file::{StateFile, StateFiles};
use super::stored::{STORED_VALUES, TEXT, WHOLE, with_field};
use super::versioned_format::{Migration, VersionedFormat};

stored_object! {
    /// The stored shape of `plugin-data/<id>/settings.json` (brief 10.2, ADR-0018, ADR-0019, ADR-0053).
    struct StoredSettings {
        required revision "revision": u64 = &WHOLE,
        required values "values": JsonObject = &STORED_VALUES,
        required sets "sets": Record<JsonObject> = &Schema::Record {
            key: &TEXT,
            value: &STORED_VALUES,
        },
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "plugin settings",
    schema: StoredSettings::SCHEMA,
    current_version: 3,
    migrations: &[
        Migration {
            // Version 2 adds the revision (settings edited in the UI, M5-3); a version 1 file is revision 1.
            from: 1,
            migrate: |document| with_field(document, "revision", 1.into()),
        },
        Migration {
            // Version 3 adds sets (ADR-0053): every value was one for all devices.
            from: 2,
            migrate: |document| with_field(document, "sets", Json::Object(JsonObject::default())),
        },
    ],
};

type Settings = Revisioned<SettingsDocument>;

/// Settings of each plugin as a JSON file (`<config>/plugin-data/<id>/settings.json`), written
/// atomically by the server only (principle 5), with a revision (ADR-0019). Updates run one after
/// another; an unreadable file is an `IO_ERROR` and is never replaced. Its `details.reason` says only
/// why the file is unreadable, never any of its text (it may hold secrets, M5-28).
#[derive(Debug)]
pub struct JsonPluginSettingsRepository {
    folder: PathBuf,
    files: StateFiles,
}

impl JsonPluginSettingsRepository {
    /// `config_folder` holds `plugin-data/`.
    pub fn new(config_folder: &Path) -> Self {
        Self {
            folder: config_folder.join("plugin-data"),
            files: StateFiles::default(),
        }
    }

    fn path(&self, id: &PluginId) -> PathBuf {
        self.folder.join(id.as_str()).join("settings.json")
    }
}

#[async_trait]
impl PluginSettingsRepository for JsonPluginSettingsRepository {
    async fn get(&self, plugin_id: &str) -> Result<Settings, DomainError> {
        let id = PluginId::parse(plugin_id)?;
        let path = self.path(&id);
        self.files.read(path, move |file| load(file, &id)).await
    }

    async fn save(
        &self,
        plugin_id: &str,
        settings: SettingsDocument,
        base_revision: u64,
    ) -> Result<Settings, DomainError> {
        let id = PluginId::parse(plugin_id)?;
        let path = self.path(&id);
        let update = move |file: &StateFile| {
            let current = load(file, &id)?;
            if current.revision != base_revision {
                let message = "The plugin settings changed meanwhile";
                return Err(revision_conflict(message, current.revision));
            }
            let stored = StoredSettings {
                revision: current.revision + 1,
                values: settings.values,
                sets: settings.sets,
            };
            file.write(&FORMAT.encode(&stored)).map_err(|reason| {
                let message = "The plugin settings could not be saved";
                DomainError::new(DomainErrorCode::IoError, message)
                    .with_details([("reason", reason.into())])
            })?;
            Ok(from_stored(stored))
        };
        self.files.change(path, update).await
    }
}

fn load(file: &StateFile, id: &PluginId) -> Result<Settings, DomainError> {
    let invalid = |reason: String| {
        let message = "Stored plugin settings are unreadable";
        DomainError::new(DomainErrorCode::IoError, message)
            .with_details([("pluginId", id.as_str().into()), ("reason", reason.into())])
    };
    let Some(raw) = file.read().map_err(invalid)? else {
        return Ok(Settings::default());
    };
    // A fixed reason: the file may hold secrets, which never go back to the UI (brief 8.8, M5-28).
    let stored = FORMAT
        .decode(raw)
        .map_err(|_| invalid("settings.json does not match the plugin settings format".into()))?;
    Ok(from_stored(stored))
}

fn from_stored(stored: StoredSettings) -> Settings {
    Revisioned {
        value: SettingsDocument {
            values: stored.values,
            sets: stored.sets,
        },
        revision: stored.revision,
    }
}
