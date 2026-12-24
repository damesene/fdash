//! Counterpart of `packages/adapters-node/src/storage/user-data-envelope.ts`.

use fdash_application::Revisioned;
use fdash_application::ports::UserDataItem;
use fdash_contracts::{Contract, Schema, UserDataDefinition, UserDataShape, Wire};
use fdash_json::{Json, to_integer};

use super::stored::{NOT_EMPTY, POSITIVE, WHOLE};
use super::versioned_format::{issue_texts, newer_version};

/// The content of one user's key, as the store works with it.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum StoredContent {
    Document(Revisioned<Json>),
    Collection {
        items: Vec<UserDataItem>,
        /// The last revision given to an item of this file.
        last_revision: u64,
    },
}

stored_object! {
    /// What a stored file holds (ADR-0032): `value` is checked with the key's declaration.
    struct Envelope {
        required schema_version "schemaVersion": u64 = &POSITIVE,
        required revision "revision": u64 = &WHOLE,
        required value "value": Json = &Schema::Unknown,
    }
}

stored_object! {
    struct StoredItem {
        required id "id": String = &NOT_EMPTY,
        required revision "revision": u64 = &POSITIVE,
        required updated_at "updatedAt": u64 = &WHOLE,
        required value "value": Json = &Schema::Unknown,
    }
}

static ITEMS: Schema = Schema::List {
    item: StoredItem::SCHEMA,
    checks: &[],
};

#[derive(Debug, PartialEq)]
pub(super) enum DecodedEnvelope {
    Current(StoredContent),
    /// Written by an older format (or before the store existed): moved aside, never migrated.
    Older {
        stored_version: i64,
    },
}

/// Reads a stored file's JSON. A `schemaVersion` below the declaration's (a missing one counts as 0)
/// is `Older`; a newer one, a broken envelope or a value the declaration refuses is an error.
pub(super) fn decode_envelope(
    definition: &UserDataDefinition,
    raw: Json,
) -> Result<DecodedEnvelope, String> {
    let version = raw.as_object().and_then(|raw| raw.get("schemaVersion"));
    let version = version.and_then(Json::as_number).and_then(to_integer);
    let stored_version = version.unwrap_or(0);
    let current = definition.schema_version;
    match u64::try_from(stored_version) {
        Ok(stored) if stored == current => {}
        Ok(stored) if stored > current => return Err(newer_version(stored, current)),
        _ => return Ok(DecodedEnvelope::Older { stored_version }),
    }
    let envelope = Envelope::parse(raw).map_err(|issues| issue_texts(&issues, ""))?;
    let content = match definition.shape {
        UserDataShape::Document => StoredContent::Document(Revisioned {
            value: checked_value(definition, envelope.value, "value")?,
            revision: envelope.revision,
        }),
        UserDataShape::Collection => StoredContent::Collection {
            items: checked_items(definition, envelope.value)?,
            last_revision: envelope.revision,
        },
    };
    Ok(DecodedEnvelope::Current(content))
}

fn checked_value(definition: &UserDataDefinition, value: Json, path: &str) -> Result<Json, String> {
    (definition.normalize)(definition.schema, value).map_err(|issues| issue_texts(&issues, path))
}

fn checked_items(
    definition: &UserDataDefinition,
    value: Json,
) -> Result<Vec<UserDataItem>, String> {
    let items: Vec<StoredItem> = fdash_contracts::parse_with(&ITEMS, value)
        .map_err(|issues| issue_texts(&issues, "value"))?;
    let checked = items.into_iter().enumerate().map(|(index, item)| {
        let path = format!("value.{index}.value");
        Ok(UserDataItem {
            value: checked_value(definition, item.value, &path)?,
            id: item.id,
            revision: item.revision,
            updated_at: i64::try_from(item.updated_at).unwrap_or(i64::MAX),
        })
    });
    checked.collect()
}

/// The file's JSON for `content`.
pub(super) fn encode_envelope(definition: &UserDataDefinition, content: &StoredContent) -> Json {
    let (revision, value) = match content {
        StoredContent::Document(document) => (document.revision, document.value.clone()),
        StoredContent::Collection {
            items,
            last_revision,
        } => {
            let items = items.iter().map(|item| stored_item(item).to_json());
            (*last_revision, Json::List(items.collect()))
        }
    };
    let envelope = Envelope {
        schema_version: definition.schema_version,
        revision,
        value,
    };
    envelope.to_json()
}

fn stored_item(item: &UserDataItem) -> StoredItem {
    StoredItem {
        id: item.id.clone(),
        revision: item.revision,
        updated_at: u64::try_from(item.updated_at).unwrap_or(0),
        value: item.value.clone(),
    }
}
