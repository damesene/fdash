//! Counterpart of `packages/adapters-node/src/storage/json-user-settings-repository.ts`.

use std::path::{Path, PathBuf};

use async_trait::async_trait;
use fdash_application::ports::UserSettingsRepository;
use fdash_application::{
    ActionBarOrder, DateFormat, NewTabLocation, Revisioned, SizeFormat, Sort, SortDirection,
    SortKey, Theme, UserSettings, UserSettingsPatch, ViewMode,
};
use fdash_contracts::{Contract, Schema, VFS_PATH_SCHEMA, VfsPathDto};
use fdash_core_api::wire::{from_path_dto, to_path_dto};
use fdash_domain::{ConflictPolicy, DomainError, DomainErrorCode, UserId};
use fdash_json::{Json, JsonObject, Record, WireText};

use super::revision_conflict;
use super::state_file::{StateFile, StateFiles};
use super::stored::{Named, POSITIVE, StoredName, TEXT, with_field};
use super::user_folders::{stored_users, user_folder};
use super::versioned_format::{Migration, VersionedFormat};
use crate::system::run_blocking;

stored_names!(
    Theme,
    DateFormat,
    SizeFormat,
    ConflictPolicy,
    NewTabLocation,
    ViewMode,
    SortKey,
    SortDirection,
);

static TEXTS: Schema = Schema::List {
    item: &TEXT,
    checks: &[],
};

stored_object! {
    struct StoredSort {
        required key "key": Named<SortKey> = SortKey::SCHEMA,
        required dir "dir": Named<SortDirection> = SortDirection::SCHEMA,
    }
}

stored_object! {
    /// Plain lists of ids, without the limits a request has, so tightening the contract never makes a
    /// stored file unreadable.
    struct StoredActionBar {
        required browsing "browsing": Vec<WireText> = &TEXTS,
        required selection "selection": Vec<WireText> = &TEXTS,
    }
}

stored_object! {
    struct StoredSettings {
        required theme "theme": Named<Theme> = Theme::SCHEMA,
        required date_format "dateFormat": Named<DateFormat> = DateFormat::SCHEMA,
        required size_format "sizeFormat": Named<SizeFormat> = SizeFormat::SCHEMA,
        required keymap "keymap": Record<Vec<WireText>> = &Schema::Record {
            key: &TEXT,
            value: &TEXTS,
        },
        required default_conflict_policy "defaultConflictPolicy": Named<ConflictPolicy> =
            ConflictPolicy::SCHEMA,
        required new_tab_location "newTabLocation": Named<NewTabLocation> = NewTabLocation::SCHEMA,
        required default_view_mode "defaultViewMode": Named<ViewMode> = ViewMode::SCHEMA,
        required default_sort "defaultSort": StoredSort = StoredSort::SCHEMA,
        required show_hidden "showHidden": bool = &Schema::Bool,
        required action_bar "actionBar": StoredActionBar = StoredActionBar::SCHEMA,
        required default_viewers "defaultViewers": Record<WireText> = &Schema::Record {
            key: &TEXT,
            value: &TEXT,
        },
        optional home_folder "homeFolder": VfsPathDto = &VFS_PATH_SCHEMA,
    }
}

stored_object! {
    /// The stored shape of `users/<userId>/settings.json` (ADR-0018, ADR-0019).
    struct StoredDocument {
        required revision "revision": u64 = &POSITIVE,
        required settings "settings": StoredSettings = StoredSettings::SCHEMA,
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "user-settings",
    schema: StoredDocument::SCHEMA,
    current_version: 3,
    migrations: &[
        // Version 2 adds the phone's action bar order; version 1 files keep the default order.
        Migration {
            from: 1,
            migrate: |document| {
                let lists = ["browsing", "selection"].map(|list| (list, Json::List(Vec::new())));
                let action_bar = Json::Object(lists.into_iter().collect());
                with_setting(document, "actionBar", action_bar)
            },
        },
        // Version 3 adds the viewers chosen per extension (M5 L5); none chosen yet.
        Migration {
            from: 2,
            migrate: |document| {
                with_setting(
                    document,
                    "defaultViewers",
                    Json::Object(JsonObject::default()),
                )
            },
        },
    ],
};

/// `document` with one field more in its `settings`.
fn with_setting(document: JsonObject, name: &str, value: Json) -> JsonObject {
    let settings = document.get("settings").and_then(Json::as_object).cloned();
    let settings = with_field(settings.unwrap_or_default(), name, value);
    with_field(document, "settings", Json::Object(settings))
}

type Settings = Revisioned<UserSettings>;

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

    async fn update(
        &self,
        user_id: &UserId,
        patch: &UserSettingsPatch,
        base_revision: u64,
    ) -> Result<Settings, DomainError> {
        let (user, patch) = (user_id.clone(), patch.clone());
        let update = move |file: &StateFile| {
            let current = load(file, &user)?;
            if current.revision != base_revision {
                let message = "The settings changed elsewhere; reload and try again";
                return Err(revision_conflict(message, current.revision));
            }
            let next = Revisioned {
                value: current.value.with(&patch),
                revision: current.revision + 1,
            };
            file.write(&FORMAT.encode(&to_stored(&next)))
                .map_err(|reason| {
                    // Only the error code: the message names OS paths, which never leave the server.
                    let message = "The settings could not be saved";
                    DomainError::new(DomainErrorCode::IoError, message)
                        .with_details([("reason", reason.into())])
                })?;
            Ok(next)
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
    let stored = FORMAT.decode(raw).map_err(invalid)?;
    from_stored(stored).map_err(|error| invalid(error.message))
}

fn from_stored(stored: StoredDocument) -> Result<Settings, DomainError> {
    let settings = stored.settings;
    let home_folder = settings.home_folder.as_ref().map(from_path_dto);
    let value = UserSettings {
        theme: settings.theme.0,
        date_format: settings.date_format.0,
        size_format: settings.size_format.0,
        keymap: settings.keymap,
        default_conflict_policy: settings.default_conflict_policy.0,
        new_tab_location: settings.new_tab_location.0,
        default_view_mode: settings.default_view_mode.0,
        default_sort: Sort {
            key: settings.default_sort.key.0,
            dir: settings.default_sort.dir.0,
        },
        show_hidden: settings.show_hidden,
        home_folder: home_folder.transpose()?,
        action_bar: ActionBarOrder {
            browsing: settings.action_bar.browsing,
            selection: settings.action_bar.selection,
        },
        default_viewers: settings.default_viewers,
    };
    Ok(Revisioned {
        value,
        revision: stored.revision,
    })
}

fn to_stored(settings: &Settings) -> StoredDocument {
    let value = &settings.value;
    StoredDocument {
        revision: settings.revision,
        settings: StoredSettings {
            theme: Named(value.theme),
            date_format: Named(value.date_format),
            size_format: Named(value.size_format),
            keymap: value.keymap.clone(),
            default_conflict_policy: Named(value.default_conflict_policy),
            new_tab_location: Named(value.new_tab_location),
            default_view_mode: Named(value.default_view_mode),
            default_sort: StoredSort {
                key: Named(value.default_sort.key),
                dir: Named(value.default_sort.dir),
            },
            show_hidden: value.show_hidden,
            action_bar: StoredActionBar {
                browsing: value.action_bar.browsing.clone(),
                selection: value.action_bar.selection.clone(),
            },
            default_viewers: value.default_viewers.clone(),
            home_folder: value.home_folder.as_ref().map(to_path_dto),
        },
    }
}
