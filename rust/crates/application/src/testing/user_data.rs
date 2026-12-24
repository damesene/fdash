//! Counterpart of `in-memory-user-data-store.ts`.

use std::collections::HashMap;
use std::sync::Mutex;

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, UserId};
use fdash_json::Json;

use super::recording::lock;
use super::settings::changed_elsewhere;
use crate::Revisioned;
use crate::ports::{NewUserDataItem, UserDataItem, UserDataKey, UserDataShape, UserDataStore};

type Stored<T> = Mutex<HashMap<(UserId, String), T>>;

/// The per-user data store in memory, with the rules of the port (ADR-0032): revisions, a counter per
/// user and key for items, `max_items`. `empty` gives a document key's value at revision 0 (`null`
/// when not given).
#[derive(Debug, Default)]
pub struct InMemoryUserDataStore {
    pub keys: Vec<UserDataKey>,
    pub empty: HashMap<String, Json>,
    documents: Stored<Revisioned<Json>>,
    collections: Stored<Collection>,
}

#[derive(Debug, Default)]
struct Collection {
    items: Vec<UserDataItem>,
    last_revision: u64,
}

impl InMemoryUserDataStore {
    pub fn new(keys: Vec<UserDataKey>) -> Self {
        Self {
            keys,
            ..Self::default()
        }
    }

    fn known(&self, key: &str, shape: UserDataShape) -> Result<&UserDataKey, DomainError> {
        let mut keys = self.keys.iter();
        keys.find(|known| known.key == key && known.shape == shape)
            .ok_or_else(|| {
                DomainError::new(DomainErrorCode::NotFound, "Unknown user data key")
                    .with_details([("key", key.into())])
            })
    }
}

fn no_item(key: &str, id: &str) -> DomainError {
    DomainError::new(DomainErrorCode::NotFound, "Item not found")
        .with_details([("key", key.into()), ("id", id.into())])
}

fn owned(user_id: &UserId, key: &str) -> (UserId, String) {
    (user_id.clone(), key.to_owned())
}

#[async_trait]
impl UserDataStore for InMemoryUserDataStore {
    async fn get_document(
        &self,
        user_id: &UserId,
        key: &str,
    ) -> Result<Revisioned<Json>, DomainError> {
        self.known(key, UserDataShape::Document)?;
        let stored = lock(&self.documents).get(&owned(user_id, key)).cloned();
        Ok(stored.unwrap_or_else(|| Revisioned {
            value: self.empty.get(key).cloned().unwrap_or(Json::Null),
            revision: 0,
        }))
    }

    async fn replace_document(
        &self,
        user_id: &UserId,
        key: &str,
        value: Json,
        base_revision: u64,
    ) -> Result<Revisioned<Json>, DomainError> {
        let current = self.get_document(user_id, key).await?.revision;
        if current != base_revision {
            return Err(changed_elsewhere(current));
        }
        let revision = current + 1;
        let next = Revisioned { value, revision };
        lock(&self.documents).insert(owned(user_id, key), next.clone());
        Ok(next)
    }

    async fn list_items(
        &self,
        user_id: &UserId,
        key: &str,
    ) -> Result<Vec<UserDataItem>, DomainError> {
        self.known(key, UserDataShape::Collection)?;
        let collections = lock(&self.collections);
        let stored = collections.get(&owned(user_id, key));
        Ok(stored.map_or_else(Vec::new, |collection| collection.items.clone()))
    }

    async fn save_item(
        &self,
        user_id: &UserId,
        key: &str,
        item: NewUserDataItem,
        base_revision: Option<u64>,
    ) -> Result<UserDataItem, DomainError> {
        let max_items = self.known(key, UserDataShape::Collection)?.max_items;
        let mut collections = lock(&self.collections);
        let collection = collections.entry(owned(user_id, key)).or_default();
        let stored = UserDataItem {
            id: item.id,
            revision: collection.last_revision + 1,
            updated_at: item.updated_at,
            value: item.value,
        };
        let is_full = max_items.is_some_and(|limit| collection.items.len() >= limit);
        let mut items = collection.items.iter_mut();
        match items.find(|known| known.id == stored.id) {
            Some(known) if Some(known.revision) != base_revision => {
                return Err(changed_elsewhere(known.revision));
            }
            Some(known) => *known = stored.clone(),
            None if base_revision.is_some() => return Err(no_item(key, &stored.id)),
            None if is_full => {
                let limit = max_items.and_then(|limit| u32::try_from(limit).ok());
                let message = "No more items can be saved";
                return Err(DomainError::new(DomainErrorCode::ValidationError, message)
                    .with_details([("limit", limit.map_or(Json::Null, Json::from))]));
            }
            None => collection.items.push(stored.clone()),
        }
        collection.last_revision = stored.revision;
        Ok(stored)
    }

    async fn delete_item(
        &self,
        user_id: &UserId,
        key: &str,
        id: &str,
        base_revision: u64,
    ) -> Result<(), DomainError> {
        self.known(key, UserDataShape::Collection)?;
        let mut collections = lock(&self.collections);
        let items = &mut collections.entry(owned(user_id, key)).or_default().items;
        let found = items.iter().find(|item| item.id == id);
        let revision = found.ok_or_else(|| no_item(key, id))?.revision;
        if revision != base_revision {
            return Err(changed_elsewhere(revision));
        }
        items.retain(|item| item.id != id);
        Ok(())
    }
}
