//! Counterpart of `packages/application/src/use-cases/user-data-store.ts`: features' per-user data
//! (ADR-0032).

use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};
use fdash_json::Json;

use super::UseCaseDeps;
use crate::ports::{AccessAction, NewUserDataItem, UserDataItem, UserDataKey, UserDataShape};
use crate::{CoreEvent, Revisioned};

/// What `GetUserData` answers: the document or the collection of the key.
#[derive(Debug, Clone, PartialEq)]
pub enum UserDataContent {
    Document(Revisioned<Json>),
    Collection(Vec<UserDataItem>),
}

impl UseCaseDeps {
    /// The declaration of a key.
    fn user_data_key(&self, key: &str) -> Result<&UserDataKey, DomainError> {
        let declared = self.user_data_keys.iter().find(|known| known.key == key);
        declared.ok_or_else(|| {
            DomainError::new(DomainErrorCode::NotFound, "Unknown user data key")
                .with_details([("key", key.into())])
        })
    }

    /// The access check of a change of the caller's own data, then whether the key has this shape.
    async fn check_user_data_change(
        &self,
        identity: &UserIdentity,
        key: &str,
        shape: UserDataShape,
    ) -> Result<(), DomainError> {
        self.check_own(identity, AccessAction::Write).await?;
        let declared = self.user_data_key(key)?.shape;
        if declared == shape {
            return Ok(());
        }
        let declared = declared.as_str();
        let message = format!("The user data \"{key}\" is a {declared}");
        let details = [("key", key.into()), ("shape", declared.into())];
        Err(DomainError::new(DomainErrorCode::ValidationError, message).with_details(details))
    }

    fn user_data_changed(
        &self,
        identity: &UserIdentity,
        key: &str,
        id: Option<&str>,
        revision: Option<u64>,
    ) {
        self.events.publish(CoreEvent::UserDataChanged {
            user_id: identity.id.clone(),
            key: key.to_owned(),
            id: id.map(str::to_owned),
            revision,
        });
    }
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
        let deps = &self.deps;
        deps.check_own(identity, AccessAction::Read).await?;
        let (store, user_id) = (&deps.user_data, &identity.id);
        Ok(match deps.user_data_key(key)?.shape {
            UserDataShape::Document => {
                UserDataContent::Document(store.get_document(user_id, key).await?)
            }
            UserDataShape::Collection => {
                UserDataContent::Collection(store.list_items(user_id, key).await?)
            }
        })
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
        let deps = &self.deps;
        deps.check_user_data_change(identity, key, UserDataShape::Document)
            .await?;
        let store = &deps.user_data;
        let saved = store
            .replace_document(&identity.id, key, value, base_revision)
            .await?;
        deps.user_data_changed(identity, key, None, Some(saved.revision));
        Ok(saved)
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
        let deps = &self.deps;
        deps.check_user_data_change(identity, key, UserDataShape::Collection)
            .await?;
        let item = NewUserDataItem {
            id: id.to_owned(),
            updated_at: deps.clock.now(),
            value,
        };
        let store = &deps.user_data;
        let saved = store
            .save_item(&identity.id, key, item, base_revision)
            .await?;
        deps.user_data_changed(identity, key, Some(&saved.id), Some(saved.revision));
        Ok(saved)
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
        let deps = &self.deps;
        deps.check_user_data_change(identity, key, UserDataShape::Collection)
            .await?;
        let store = &deps.user_data;
        store
            .delete_item(&identity.id, key, id, base_revision)
            .await?;
        deps.user_data_changed(identity, key, Some(id), None);
        Ok(())
    }
}
