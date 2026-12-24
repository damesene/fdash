//! Counterpart of `packages/application/src/ports/user-data-store.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, UserId, text_enum};
use fdash_json::Json;

use crate::Revisioned;

text_enum! {
    /// How a feature's per-user data is kept (ADR-0032): one value, or items by id.
    UserDataShape {
        Document = "document",
        Collection = "collection",
    }
}

/// What the core knows of a declared key; the values themselves are opaque JSON here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserDataKey {
    pub key: String,
    pub shape: UserDataShape,
    /// Collections only: most items a user keeps.
    pub max_items: Option<usize>,
}

/// One item of a collection, with its own revision (ADR-0019).
#[derive(Debug, Clone, PartialEq)]
pub struct UserDataItem {
    pub id: String,
    pub revision: u64,
    /// Milliseconds since the Unix epoch.
    pub updated_at: i64,
    pub value: Json,
}

/// An item to store.
#[derive(Debug, Clone, PartialEq)]
pub struct NewUserDataItem {
    pub id: String,
    pub updated_at: i64,
    pub value: Json,
}

/// The generic per-user data store of features (ADR-0032): for each user and declared key one
/// document or one collection. Values are JSON, already validated against the key's declaration at
/// the boundary; the store validates them again when it reads them from disk.
///
/// Promises: changes of one user and key run one after another and are stored atomically (`IO_ERROR`
/// when that fails); a key the store does not know is `NOT_FOUND`. A document of a user who never
/// stored one is the key's empty value at revision 0. An item's revision is higher than any revision
/// of that user's key before, so an item deleted and created again never repeats one. A create past
/// `max_items` is `VALIDATION_ERROR` with `details.limit`.
#[async_trait]
pub trait UserDataStore: fmt::Debug + Send + Sync {
    async fn get_document(
        &self,
        user_id: &UserId,
        key: &str,
    ) -> Result<Revisioned<Json>, DomainError>;

    /// Replaces the document when the stored revision is `base_revision`; otherwise `CONFLICT`.
    async fn replace_document(
        &self,
        user_id: &UserId,
        key: &str,
        value: Json,
        base_revision: u64,
    ) -> Result<Revisioned<Json>, DomainError>;

    /// Every item, in the order they were created.
    async fn list_items(
        &self,
        user_id: &UserId,
        key: &str,
    ) -> Result<Vec<UserDataItem>, DomainError>;

    /// Stores an item: no `base_revision` creates it (`CONFLICT` when it exists), otherwise it
    /// replaces that revision (`CONFLICT` on a mismatch, `NOT_FOUND` when missing).
    async fn save_item(
        &self,
        user_id: &UserId,
        key: &str,
        item: NewUserDataItem,
        base_revision: Option<u64>,
    ) -> Result<UserDataItem, DomainError>;

    /// Deletes an item at `base_revision`; `CONFLICT` on a mismatch, `NOT_FOUND` when missing.
    async fn delete_item(
        &self,
        user_id: &UserId,
        key: &str,
        id: &str,
        base_revision: u64,
    ) -> Result<(), DomainError>;
}
