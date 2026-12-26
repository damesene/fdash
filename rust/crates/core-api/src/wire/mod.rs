//! The one mapping between domain values and the types of the contracts, shared by every boundary that
//! crosses it (the core API, worker messages, stored jobs). The adapters and the job runtime use only this
//! module of the crate.
//!
//! A value of the contracts has passed its schema, so a `from` function checks only what the domain
//! adds. Texts that the domain keeps as `String` (ids, step refs) are refused when they hold a lone
//! surrogate; messages for people have U+FFFD in its place.

mod file_edit_dto;
mod job_event_dto;
mod job_label_dto;
mod numbers;
mod path_dto;
mod plan_dto;
mod plugin_index_dto;
mod settings_values;
mod step_record_dto;
mod text_encoding;
mod values;

pub use file_edit_dto::{file_edits_to_dto, file_part, sha256_from_text, sha256_text};
pub use job_event_dto::{
    error_from_dto, error_to_dto, progress_from_dto, progress_to_dto, question_from_dto,
    question_to_dto, result_to_dto, step_from_dto, step_to_dto, worker_result_from_dto,
};
pub use job_label_dto::{label_from_dto, label_to_dto};
pub use numbers::{count_from_dto, count_to_dto};
pub use path_dto::{
    from_path_dto, from_segment_dto, paths_from_dto, plain_text, segments_from_dto, to_path_dto,
    to_segment_dto,
};
pub use plan_dto::{
    WriteFileContents, operation_from_dto, operation_to_dto, plan_from_dto, plan_to_dto,
    write_file_digest,
};
pub use plugin_index_dto::{
    index_package_to_dto, plugin_index_from_dto, plugin_index_to_dto, repository_problem_from_dto,
    repository_problem_to_dto,
};
pub use settings_values::{check_stored_settings, default_settings};
pub(crate) use settings_values::{settings_fields, settings_of};
pub use step_record_dto::{
    intended_step_from_dto, intended_step_to_dto, job_folder_from_dto, job_folder_to_dto,
    made_from_dto, made_to_dto, recorded_intent_from_dto, recorded_step_from_dto,
    recorded_step_to_dto,
};
pub use text_encoding::{text_encoding_from_dto, text_encoding_to_dto};
pub use values::{
    capabilities_from_dto, capabilities_to_dto, clipboard_mode_from_dto, clipboard_mode_to_dto,
    conflict_policy_from_dto, conflict_policy_to_dto, conflict_resolution_from_dto,
    conflict_resolution_to_dto, entry_kind_from_dto, entry_kind_to_dto, error_code_from_dto,
    error_code_to_dto,
};
