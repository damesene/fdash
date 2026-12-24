//! Counterpart of `packages/adapters-node/src/persistence/sqlite/label-codec.ts`: the `label_json` column
//! of the `jobs` table (schema 5), what a job does, as data. Rows written before have only the text
//! column `label`; they read as a text label. The shape belongs to this adapter; it equals the wire form
//! today, so the wire mapping converts it.

use fdash_contracts::{
    JobLabelDto, Literal, PATH_SEGMENT_SCHEMA, Schema, TaggedOption, VFS_PATH_SCHEMA,
};
use fdash_core_api::wire::{label_from_dto, label_to_dto};
use fdash_domain::JobLabel;
use fdash_json::WireText;

use super::plan_codec::tagged;
use crate::server::storage::stored::{TEXT, WHOLE, list, object, optional, required};
use crate::server::storage::versioned_format::{Migration, VersionedFormat};

static ITEMS: Schema = object(&[
    required("names", &list(&PATH_SEGMENT_SCHEMA)),
    required("count", &WHOLE),
]);

static LABEL: Schema = tagged!("kind":
    "copy" => [required("items", &ITEMS), optional("target", &VFS_PATH_SCHEMA)],
    "move" => [required("items", &ITEMS), optional("target", &VFS_PATH_SCHEMA)],
    "delete" => [required("items", &ITEMS)],
    "rename" => [required("items", &ITEMS), required("newName", &PATH_SEGMENT_SCHEMA)],
    "newFolder" => [required("items", &ITEMS), required("target", &VFS_PATH_SCHEMA)],
    // Version 2: upload jobs (ADR-0029).
    "upload" => [required("items", &ITEMS), required("target", &VFS_PATH_SCHEMA)],
    // Version 3: download jobs (ADR-0033).
    "download" => [required("items", &ITEMS), required("fileName", &PATH_SEGMENT_SCHEMA)],
    "plugin" => [
        required("pluginId", &TEXT),
        optional("commandId", &TEXT),
        required("title", &TEXT),
        optional("items", &ITEMS)
    ],
    "text" => [required("text", &TEXT)],
);

/// Versions 2 and 3 only added a kind: every older label reads as it is.
static FORMAT: VersionedFormat = VersionedFormat {
    name: "job-label",
    schema: &LABEL,
    current_version: 3,
    migrations: &[
        Migration {
            from: 1,
            migrate: |document| document,
        },
        Migration {
            from: 2,
            migrate: |document| document,
        },
    ],
};

/// The `label` and `label_json` values of a job's row: the text column only keeps a text label.
pub(super) fn label_to_columns(label: &JobLabel) -> (String, String) {
    let text = match label {
        JobLabel::Text { text } => text.to_string_lossy().into_owned(),
        _ => String::new(),
    };
    (text, FORMAT.encode_text(&label_to_dto(label)))
}

/// A row's label: from `label_json`, or the text of a row written before schema 5. The label only
/// describes the job, so when it is unreadable the text column stands in.
pub(super) fn label_from_columns(text: String, json: Option<&str>) -> JobLabel {
    let stored = json.and_then(|json| FORMAT.decode_text::<JobLabelDto>(json).ok());
    let label = stored.and_then(|stored| label_from_dto(&stored).ok());
    label.unwrap_or_else(|| JobLabel::Text {
        text: WireText::from(text),
    })
}
