//! Counterpart of `packages/core-api/src/handlers/user-data-handlers.ts`: features' per-user data
//! (ADR-0032), one set of routes for every declared key. A value is checked here, at the boundary, with
//! its key's declaration (schema and size); the use cases check access, the key and its shape.

use fdash_application::ports::UserDataItem;
use fdash_application::use_cases::UserDataContent;
use fdash_contracts::{
    SaveUserDataRequest, UserCollectionResponseDto, UserDataDefinition, UserDataItemDto,
    UserDataItemParams, UserDataKeyParams, UserDataResponseDto, UserDocumentResponseDto,
};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::timestamp;

fn checked_value(api: &Context, key: &str, value: Json) -> Result<Json, DomainError> {
    // An unknown key is the use case's `NOT_FOUND`; nothing to check here.
    let Some(definition) = UserDataDefinition::find(api.user_data, key) else {
        return Ok(value);
    };
    let checked = definition.check_value(value, definition.value_limit());
    checked.map_err(|problem| {
        let message = format!("Invalid {key}: {problem}");
        DomainError::new(DomainErrorCode::ValidationError, message)
            .with_details([("key", key.into())])
    })
}

fn item_to_dto(item: UserDataItem) -> UserDataItemDto {
    UserDataItemDto {
        id: item.id,
        revision: item.revision,
        updated_at: timestamp(item.updated_at),
        value: item.value,
    }
}

fn document_reply(key: String, revision: u64, value: Json) -> Reply {
    let document = UserDocumentResponseDto {
        key,
        revision,
        value,
    };
    Reply::revised(UserDataResponseDto::Document(document), revision)
}

pub(super) async fn get(api: &Context, mut input: Input) -> Handled {
    let key = input.params::<UserDataKeyParams>()?.key;
    let data = api.use_cases.get_user_data.execute(input.caller()?, &key);
    Ok(match data.await? {
        UserDataContent::Document(document) => {
            document_reply(key, document.revision, document.value)
        }
        UserDataContent::Collection(items) => {
            let items = items.into_iter().map(item_to_dto).collect();
            let collection = UserCollectionResponseDto { key, items };
            Reply::new(UserDataResponseDto::Collection(collection))
        }
    })
}

pub(super) async fn save_document(api: &Context, mut input: Input) -> Handled {
    let key = input.params::<UserDataKeyParams>()?.key;
    let value = checked_value(api, &key, input.body::<SaveUserDataRequest>()?.value)?;
    let documents = &api.use_cases.save_user_document;
    let saved = documents.execute(input.caller()?, &key, value, input.revision()?);
    let saved = saved.await?;
    Ok(document_reply(key, saved.revision, saved.value))
}

pub(super) async fn save_item(api: &Context, mut input: Input) -> Handled {
    let UserDataItemParams { key, id } = input.params()?;
    let value = checked_value(api, &key, input.body::<SaveUserDataRequest>()?.value)?;
    let items = &api.use_cases.save_user_data_item;
    let saved = items.execute(input.caller()?, &key, &id, value, input.base_revision);
    let saved = saved.await?;
    let revision = saved.revision;
    Ok(Reply::revised(item_to_dto(saved), revision))
}

pub(super) async fn delete_item(api: &Context, mut input: Input) -> Handled {
    let UserDataItemParams { key, id } = input.params()?;
    let items = &api.use_cases.delete_user_data_item;
    let deleted = items.execute(input.caller()?, &key, &id, input.revision()?);
    deleted.await?;
    Ok(Reply::empty())
}
