//! The personal settings, a JSON file for each user.

use std::path::{Path, PathBuf};

use async_trait::async_trait;
use fdash_application::ports::UserSettingsRepository;
use fdash_application::{Revisioned, SettingsDocument};
use fdash_contracts::{Contract, Schema};
use fdash_core_api::wire::{check_stored_settings, default_settings};
use fdash_domain::{DomainError, DomainErrorCode, UserId};
use fdash_json::{Json, JsonObject, Record};

use super::revision_conflict;
use super::state_file::{StateFile, StateFiles};
use super::stored::{POSITIVE, STORED_VALUES, TEXT, with_field};
use super::user_folders::{stored_users, user_folder};
use super::versioned_format::{Migration, VersionedFormat};
use crate::system::run_blocking;

stored_object! {
    /// The stored shape of `users/<userId>/settings.json` (ADR-0018, ADR-0019, ADR-0053): the chosen values by
    /// field, that of a module as `<module>.<name>`.
    struct StoredDocument {
        required revision "revision": u64 = &POSITIVE,
        required values "values": JsonObject = &STORED_VALUES,
        required sets "sets": Record<JsonObject> = &Schema::Record {
            key: &TEXT,
            value: &STORED_VALUES,
        },
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "user-settings",
    schema: StoredDocument::SCHEMA,
    current_version: 4,
    migrations: &[
        // Version 2 added the phone's action bar order and version 3 the viewers chosen per extension. A file
        // without them has the defaults, which version 4 does not store.
        Migration {
            from: 1,
            migrate: |document| document,
        },
        Migration {
            from: 2,
            migrate: |document| document,
        },
        // Version 4 has only what was chosen, and sets (ADR-0053): every value was one for all devices.
        Migration {
            from: 3,
            migrate: only_chosen,
        },
    ],
};

fn only_chosen(document: JsonObject) -> JsonObject {
    // One without them is left as it is, and the check of the current version refuses it.
    let Some(settings) = document.get("settings").and_then(Json::as_object).cloned() else {
        return document;
    };
    let defaults = default_settings();
    let chosen = settings.into_iter();
    let chosen = chosen.filter(|entry| !defaults.iter().any(|default| default == entry));
    let values = Json::Object(chosen.collect());
    let rest = document.into_iter().filter(|(key, _)| *key != "settings");
    let document = with_field(rest.collect(), "values", values);
    with_field(document, "sets", Json::Object(JsonObject::default()))
}

type Settings = Revisioned<SettingsDocument>;

/// Personal settings as one JSON file per user under the configuration folder
/// (`users/<userId>/settings.json`), written atomically; updates of one user run one after another. An
/// unreadable file is an `IO_ERROR` naming it and is never replaced.
#[derive(Debug)]
pub struct JsonUserSettingsRepository {
    folder: PathBuf,
    files: StateFiles,
}

impl JsonUserSettingsRepository {
    /// `config_folder` holds `users/<userId>/settings.json`.
    pub fn new(config_folder: &Path) -> Self {
        Self {
            folder: config_folder.to_owned(),
            files: StateFiles::default(),
        }
    }

    /// Checks every stored settings file at startup (brief 10.2): the first unreadable one is the error.
    pub async fn verify_all(&self) -> Result<(), DomainError> {
        let folder = self.folder.clone();
        let message = "The users folder of the settings is unreadable";
        let users = run_blocking(move || stored_users(&folder, message)).await?;
        for user_id in users {
            self.get(&user_id).await?;
        }
        Ok(())
    }

    fn path(&self, user_id: &UserId) -> PathBuf {
        user_folder(&self.folder, user_id).join("settings.json")
    }
}

#[async_trait]
impl UserSettingsRepository for JsonUserSettingsRepository {
    async fn get(&self, user_id: &UserId) -> Result<Settings, DomainError> {
        let user = user_id.clone();
        let read = move |file: &StateFile| load(file, &user);
        self.files.read(self.path(user_id), read).await
    }

    async fn save(
        &self,
        user_id: &UserId,
        settings: SettingsDocument,
        base_revision: u64,
    ) -> Result<Settings, DomainError> {
        let user = user_id.clone();
        let update = move |file: &StateFile| {
            let current = load(file, &user)?.revision;
            if current != base_revision {
                let message = "The settings changed elsewhere; reload and try again";
                return Err(revision_conflict(message, current));
            }
            let stored = StoredDocument {
                revision: current + 1,
                values: settings.values,
                sets: settings.sets,
            };
            file.write(&FORMAT.encode(&stored)).map_err(|reason| {
                // Only the error code: the message names OS paths, which never leave the server.
                let message = "The settings could not be saved";
                DomainError::new(DomainErrorCode::IoError, message)
                    .with_details([("reason", reason.into())])
            })?;
            Ok(from_stored(stored))
        };
        self.files.change(self.path(user_id), update).await
    }
}

fn load(file: &StateFile, user_id: &UserId) -> Result<Settings, DomainError> {
    let invalid = |reason: String| {
        let name = format!("users/{user_id}/settings.json");
        DomainError::new(DomainErrorCode::IoError, "Stored settings are unreadable")
            .with_details([("file", name.into()), ("reason", reason.into())])
    };
    let Some(raw) = file.read().map_err(invalid)? else {
        return Ok(Settings::default());
    };
    let settings = from_stored(FORMAT.decode(raw).map_err(invalid)?);
    let SettingsDocument { values, sets } = &settings.value;
    for values in [values].into_iter().chain(sets.iter().map(|(_, set)| set)) {
        check_stored_settings(values).map_err(invalid)?;
    }
    Ok(settings)
}

fn from_stored(stored: StoredDocument) -> Settings {
    Revisioned {
        value: SettingsDocument {
            values: stored.values,
            sets: stored.sets,
        },
        revision: stored.revision,
    }
}
