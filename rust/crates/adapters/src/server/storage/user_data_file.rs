//! Counterpart of `#read` in `packages/adapters-node/src/storage/json-user-data-store.ts`.

use fdash_application::Revisioned;
use fdash_application::ports::Logger;
use fdash_contracts::{UserDataDefinition, UserDataShape};
use fdash_domain::{DomainError, DomainErrorCode, UserId};
use fdash_json::{Json, from_integer};

use super::state_file::StateFile;
use super::user_data_envelope::{DecodedEnvelope, StoredContent, decode_envelope};
use super::whole_number;

/// The content of a user's file; one of an older version is moved aside. It blocks.
pub(super) fn read_content(
    file: &StateFile,
    user_id: &UserId,
    definition: &UserDataDefinition,
    logger: &(dyn Logger + 'static),
) -> Result<StoredContent, DomainError> {
    let name = format!("users/{user_id}/{}.json", definition.key);
    let invalid = |reason: String| {
        let message = format!("Stored {} are unreadable", definition.key);
        DomainError::new(DomainErrorCode::IoError, message)
            .with_details([("file", name.as_str().into()), ("reason", reason.into())])
    };
    let Some(raw) = file.read().map_err(invalid)? else {
        return empty_content(definition).map_err(invalid);
    };
    let stored_version = match decode_envelope(definition, raw).map_err(invalid)? {
        DecodedEnvelope::Current(content) => return Ok(content),
        DecodedEnvelope::Older { stored_version } => stored_version,
    };
    file.move_aside()
        .map_err(|code| invalid(format!("moving the older file aside failed: {code}")))?;
    logger.warn(
        "Stored user data of an older version moved aside; the feature starts empty",
        [
            ("userId", user_id.as_str().into()),
            ("file", format!("{name}.old").into()),
            ("storedVersion", Json::Number(from_integer(stored_version))),
            ("currentVersion", whole_number(definition.schema_version)),
        ],
    );
    empty_content(definition).map_err(invalid)
}

fn empty_content(definition: &UserDataDefinition) -> Result<StoredContent, String> {
    if definition.shape == UserDataShape::Collection {
        return Ok(StoredContent::Collection {
            items: Vec::new(),
            last_revision: 0,
        });
    }
    let value = Json::parse(definition.empty.unwrap_or("null"));
    let value = value.map_err(|error| error.to_string())?;
    Ok(StoredContent::Document(Revisioned { value, revision: 0 }))
}
