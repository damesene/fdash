//! The state that is kept in JSON files.

#[macro_use]
pub mod stored;

mod json_plugin_settings_repository;
mod json_plugin_state_repository;
mod json_user_data_store;
mod json_user_settings_repository;
mod pretty_json;
mod state_document;
mod state_file;
mod user_data_envelope;
mod user_data_file;
mod user_folders;
pub(in crate::server) mod versioned_format;

pub use json_plugin_settings_repository::JsonPluginSettingsRepository;
pub use json_plugin_state_repository::JsonPluginStateRepository;
pub use json_user_data_store::{JsonUserDataStore, JsonUserDataStoreOptions};
pub use json_user_settings_repository::JsonUserSettingsRepository;
pub use state_document::StateDocument;
pub(crate) use state_file::StateFile;
pub use versioned_format::{Migration, VersionedFormat};

use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{Json, from_integer};

/// A revision conflict (ADR-0019) with the revision stored now.
fn revision_conflict(message: impl Into<String>, current_revision: u64) -> DomainError {
    DomainError::new(DomainErrorCode::Conflict, message)
        .with_details([("currentRevision", whole_number(current_revision))])
}

fn whole_number(value: u64) -> Json {
    Json::Number(from_integer(i64::try_from(value).unwrap_or(i64::MAX)))
}
