//! Counterpart of `packages/application/src/use-cases/user-data-store.ts`: features' per-user data
//! (ADR-0032).

use fdash_domain::{DomainError, UserIdentity};
use fdash_json::Json;

use super::not_ported::not_ported;
use crate::Revisioned;
use crate::ports::UserDataItem;

/// What `GetUserData` answers: the document or the collection of the key.
#[derive(Debug, Clone, PartialEq)]
pub enum UserDataContent {
    Document(Revisioned<Json>),
    Collection(Vec<UserDataItem>),
}

use_case! {
    /// The caller's data of one key: a document with its revision, or a collection's items. An
    /// undeclared key is `NOT_FOUND`.
    GetUserData
}

impl GetUserData {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        key: &str,
    ) -> Result<UserDataContent, DomainError> {
        not_ported("GetUserData", (&self.deps, identity, key)).await
    }
}

use_case! {
    /// Replaces a document, based on the revision the client saw (ADR-0019); announced as
    /// `userData.changed` to the user's other clients.
    SaveUserDocument
}

impl SaveUserDocument {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        key: &str,
        value: Json,
        base_revision: u64,
    ) -> Result<Revisioned<Json>, DomainError> {
        let inputs = (&self.deps, identity, key, value, base_revision);
        not_ported("SaveUserDocument", inputs).await
    }
}

use_case! {
    /// Creates an item (`base_revision` `None`) or replaces the revision the client saw.
    SaveUserDataItem
}

impl SaveUserDataItem {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        key: &str,
        id: &str,
        value: Json,
        base_revision: Option<u64>,
    ) -> Result<UserDataItem, DomainError> {
        let inputs = (&self.deps, identity, key, id, value, base_revision);
        not_ported("SaveUserDataItem", inputs).await
    }
}

use_case! {
    /// Deletes an item at the revision the client saw; announced without a revision.
    DeleteUserDataItem
}

impl DeleteUserDataItem {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        key: &str,
        id: &str,
        base_revision: u64,
    ) -> Result<(), DomainError> {
        let inputs = (&self.deps, identity, key, id, base_revision);
        not_ported("DeleteUserDataItem", inputs).await
    }
}
