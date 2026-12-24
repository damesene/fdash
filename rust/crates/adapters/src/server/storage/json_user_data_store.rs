//! Counterpart of `packages/adapters-node/src/storage/json-user-data-store.ts`.

use std::path::PathBuf;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::Revisioned;
use fdash_application::ports::{Logger, NewUserDataItem, UserDataItem, UserDataStore};
use fdash_contracts::{UserDataDefinition, UserDataShape};
use fdash_domain::{DomainError, DomainErrorCode, UserId};
use fdash_json::Json;

use super::state_file::{StateFile, StateFiles, names_in};
use super::user_data_envelope::{StoredContent, encode_envelope};
use super::user_data_file::read_content;
use super::user_folders::{stored_users, user_folder};
use super::{revision_conflict, whole_number};
use crate::system::run_blocking;

#[derive(Debug, Clone)]
pub struct JsonUserDataStoreOptions {
    /// The configuration folder, which holds `users/<userId>/<key>.json`.
    pub folder: PathBuf,
    pub definitions: Vec<&'static UserDataDefinition>,
    pub logger: Arc<dyn Logger>,
    /// Files of the core in a user's folder (`settings.json`), never reported as orphans.
    pub core_files: Vec<String>,
}

/// The per-user data of features as JSON files (ADR-0032): `users/<userId>/<key>.json`, an envelope
/// `{ schemaVersion, revision, value }`. A document keeps its value and revision; a collection keeps
/// its items (`value`, each with `id`, `revision`, `updatedAt` and `value`) and in `revision` the last
/// revision it gave, so a deleted and created item never repeats one.
///
/// Every operation of one user and key runs after the previous one; writes are atomic. A file of an
/// older `schemaVersion` is moved aside to `<key>.json.old` with a warning and the key starts empty
/// (no migrations until v1, AGENTS.md); a newer or invalid file is an `IO_ERROR` naming it and is
/// never replaced.
#[derive(Debug)]
pub struct JsonUserDataStore {
    options: JsonUserDataStoreOptions,
    files: StateFiles,
}

/// What an operation answers, and the content to write when it changed.
struct Outcome<T> {
    answer: T,
    changed: Option<StoredContent>,
}

impl JsonUserDataStore {
    pub fn new(options: JsonUserDataStoreOptions) -> Self {
        Self {
            options,
            files: StateFiles::default(),
        }
    }

    /// At startup: reads every user's file of every declared key (moving older ones aside, stopping on
    /// an invalid one, brief 10.2) and reports files whose key is not declared (an orphan of a removed
    /// feature) with a warning. Orphans are never deleted.
    pub async fn verify_all(&self) -> Result<(), DomainError> {
        let folder = self.options.folder.clone();
        let users =
            run_blocking(move || stored_users(&folder, "The users folder is unreadable")).await?;
        for user_id in users {
            for definition in &self.options.definitions {
                let read = |_| {
                    Ok(Outcome {
                        answer: (),
                        changed: None,
                    })
                };
                self.run(&user_id, definition, read).await?;
            }
            self.report_orphans(&user_id).await?;
        }
        Ok(())
    }

    async fn report_orphans(&self, user_id: &UserId) -> Result<(), DomainError> {
        let folder = user_folder(&self.options.folder, user_id);
        let names = run_blocking(move || Ok(names_in(&folder).ok().flatten())).await?;
        for name in names.unwrap_or_default() {
            let key = name
                .strip_suffix(".json")
                .filter(|key| !key.starts_with('.'));
            let is_unknown = key.is_some_and(|key| self.definition(key).is_none());
            if is_unknown && !self.options.core_files.contains(&name) {
                let file = format!("users/{user_id}/{name}");
                self.options.logger.warn(
                    "Stored user data of a key no feature declares is kept but not used",
                    [("userId", user_id.as_str().into()), ("file", file.into())],
                );
            }
        }
        Ok(())
    }

    fn definition(&self, key: &str) -> Option<&'static UserDataDefinition> {
        UserDataDefinition::find(&self.options.definitions, key)
    }

    fn declared(
        &self,
        key: &str,
        shape: UserDataShape,
    ) -> Result<&'static UserDataDefinition, DomainError> {
        let definition = self.definition(key);
        definition
            .filter(|definition| definition.shape == shape)
            .ok_or_else(|| unknown_key(key))
    }

    /// Runs one operation on a user's key after the previous one: reads the file, lets `change` answer
    /// and say what to write, writes it.
    async fn run<T: Send + 'static>(
        &self,
        user_id: &UserId,
        definition: &'static UserDataDefinition,
        change: impl FnOnce(StoredContent) -> Result<Outcome<T>, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        let key = definition.key;
        let path = user_folder(&self.options.folder, user_id).join(format!("{key}.json"));
        let logger = Arc::clone(&self.options.logger);
        let user_id = user_id.clone();
        let run = move |file: &StateFile| {
            let current = read_content(file, &user_id, definition, logger.as_ref())?;
            let Outcome { answer, changed } = change(current)?;
            if let Some(content) = changed {
                let stored = encode_envelope(definition, &content);
                file.write(&stored).map_err(|reason| {
                    // Only the error code: the message names OS paths, which never leave the server.
                    let message = format!("The {key} could not be saved");
                    DomainError::new(DomainErrorCode::IoError, message)
                        .with_details([("reason", reason.into())])
                })?;
            }
            Ok(answer)
        };
        self.files.change(path, run).await
    }

    async fn on_document<T: Send + 'static>(
        &self,
        user_id: &UserId,
        key: &str,
        change: impl FnOnce(Revisioned<Json>) -> Result<Outcome<T>, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        let definition = self.declared(key, UserDataShape::Document)?;
        let on_content = move |content| match content {
            StoredContent::Document(document) => change(document),
            StoredContent::Collection { .. } => Err(unknown_key(definition.key)),
        };
        self.run(user_id, definition, on_content).await
    }

    /// `change` gets the items and the last revision given to one.
    async fn on_items<T: Send + 'static>(
        &self,
        user_id: &UserId,
        key: &str,
        change: impl FnOnce(Vec<UserDataItem>, u64) -> Result<Outcome<T>, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        let definition = self.declared(key, UserDataShape::Collection)?;
        let on_content = move |content| match content {
            StoredContent::Collection {
                items,
                last_revision,
            } => change(items, last_revision),
            StoredContent::Document(_) => Err(unknown_key(definition.key)),
        };
        self.run(user_id, definition, on_content).await
    }
}

#[async_trait]
impl UserDataStore for JsonUserDataStore {
    async fn get_document(
        &self,
        user_id: &UserId,
        key: &str,
    ) -> Result<Revisioned<Json>, DomainError> {
        let read = |answer| {
            Ok(Outcome {
                answer,
                changed: None,
            })
        };
        self.on_document(user_id, key, read).await
    }

    async fn replace_document(
        &self,
        user_id: &UserId,
        key: &str,
        value: Json,
        base_revision: u64,
    ) -> Result<Revisioned<Json>, DomainError> {
        let name = key.to_owned();
        let replace = move |document: Revisioned<Json>| {
            if document.revision != base_revision {
                return Err(changed_elsewhere(&name, document.revision));
            }
            let stored = Revisioned {
                value,
                revision: document.revision + 1,
            };
            Ok(Outcome {
                answer: stored.clone(),
                changed: Some(StoredContent::Document(stored)),
            })
        };
        self.on_document(user_id, key, replace).await
    }

    async fn list_items(
        &self,
        user_id: &UserId,
        key: &str,
    ) -> Result<Vec<UserDataItem>, DomainError> {
        let read = |answer, _| {
            Ok(Outcome {
                answer,
                changed: None,
            })
        };
        self.on_items(user_id, key, read).await
    }

    async fn save_item(
        &self,
        user_id: &UserId,
        key: &str,
        item: NewUserDataItem,
        base_revision: Option<u64>,
    ) -> Result<UserDataItem, DomainError> {
        let name = key.to_owned();
        let max_items = self.definition(key).and_then(|found| found.max_items);
        let save = move |mut items: Vec<UserDataItem>, last_revision: u64| {
            let next = UserDataItem {
                id: item.id,
                revision: last_revision + 1,
                updated_at: item.updated_at,
                value: item.value,
            };
            let count = items.len();
            match items.iter_mut().find(|stored| stored.id == next.id) {
                Some(stored) if Some(stored.revision) == base_revision => *stored = next.clone(),
                Some(stored) => return Err(changed_elsewhere(&name, stored.revision)),
                None if base_revision.is_some() => return Err(item_not_found(&name, &next.id)),
                None => match max_items.filter(|limit| count >= *limit) {
                    Some(limit) => return Err(too_many_items(limit)),
                    None => items.push(next.clone()),
                },
            }
            Ok(Outcome {
                changed: Some(StoredContent::Collection {
                    items,
                    last_revision: next.revision,
                }),
                answer: next,
            })
        };
        self.on_items(user_id, key, save).await
    }

    async fn delete_item(
        &self,
        user_id: &UserId,
        key: &str,
        id: &str,
        base_revision: u64,
    ) -> Result<(), DomainError> {
        let (name, id) = (key.to_owned(), id.to_owned());
        let delete = move |mut items: Vec<UserDataItem>, last_revision| {
            let stored = items.iter().find(|item| item.id == id);
            let stored = stored.ok_or_else(|| item_not_found(&name, &id))?;
            if stored.revision != base_revision {
                return Err(changed_elsewhere(&name, stored.revision));
            }
            items.retain(|item| item.id != id);
            Ok(Outcome {
                answer: (),
                changed: Some(StoredContent::Collection {
                    items,
                    last_revision,
                }),
            })
        };
        self.on_items(user_id, key, delete).await
    }
}

fn unknown_key(key: &str) -> DomainError {
    DomainError::new(DomainErrorCode::NotFound, "Unknown user data key")
        .with_details([("key", key.into())])
}

fn item_not_found(key: &str, id: &str) -> DomainError {
    DomainError::new(DomainErrorCode::NotFound, "Item not found")
        .with_details([("key", key.into()), ("id", id.into())])
}

fn too_many_items(limit: usize) -> DomainError {
    let message = format!("At most {limit} items can be saved");
    DomainError::new(DomainErrorCode::ValidationError, message)
        .with_details([("limit", whole_number(limit as u64))])
}

fn changed_elsewhere(key: &str, revision: u64) -> DomainError {
    let message = format!("The {key} changed elsewhere; reload and try again");
    revision_conflict(message, revision)
}
