//! Entities, value objects and domain rules, without any I/O.

#[macro_use]
mod macros;

mod conflict;
mod content_probe;
mod device_kind;
mod download_job;
mod entry;
mod entry_name;
mod errors;
mod file_content;
mod file_edit;
mod file_edit_rules;
mod identity;
mod ids;
mod job;
mod job_factory;
mod job_folder;
mod job_label;
mod job_retry;
mod job_state_machine;
mod job_step;
mod mount;
mod name_filter;
mod name_rules;
mod operation;
mod partial_file;
mod path_key;
mod path_text;
mod plan;
mod plan_builder;
mod plan_template;
mod plan_validator;
mod plugin;
mod plugin_form;
mod rendition_size_policy;
mod root;
mod semver;
mod step_intent;
mod upload_job;
mod vfs_path;

pub use conflict::{ConflictPolicy, ConflictResolution, numbered_names};
pub use content_probe::{
    CONTENT_PROBE_BYTES, ContentCandidate, ContentRule, ContentTest, MagicBytes, hex_bytes,
    looks_like_text, probe_content,
};
pub use device_kind::DeviceKind;
pub use download_job::{
    DownloadInterruption, DownloadRun, MAX_DOWNLOAD_ITEMS, create_download_job, download_file_name,
    download_interrupted, download_label, download_plan,
};
pub use entry::{DirectoryListing, Entry, EntryKind, Symlink};
pub use entry_name::{EntryName, readable_text};
pub use errors::{DomainError, DomainErrorCode};
pub use file_content::FileContent;
pub use file_edit::{EditChange, EditPiece, ExpectedFile, FileEdit, FilePart, Sha256Sum};
pub use file_edit_rules::{MAX_EDIT_CHANGES, MAX_EDIT_PIECES, MAX_EDIT_TEXT, MAX_PLAN_EDIT_BYTES};
pub use identity::UserIdentity;
pub use ids::{JobId, PlanId, ProviderId, RootId, UserId};
pub use job::{
    ClipboardMode, Job, JobDraft, JobKind, JobPhase, JobProgress, JobReport, JobResult, JobStatus,
    JobTask, NewJob, PlanChoices, PlanTemplateDraft, TemplateOperation, TransferDraft,
};
pub use job_factory::{
    MAX_DRAFT_SOURCES, add_to_draft, consume_draft, create_draft_job, create_plan_job,
    create_plugin_task_job,
};
pub use job_folder::{FolderChange, JobFolder};
pub use job_label::{
    JobLabel, JobLabelItems, MAX_LABEL_NAMES, draft_label, label_items, plan_label,
};
pub use job_retry::{build_retry_plan, check_retryable, mark_retried, remaining_plan};
pub use job_state_machine::transition_job;
pub use job_step::{JobStep, JobStepStatus, StepEnding, StepRef};
pub use mount::{mount_chain, path_lineage};
pub use name_filter::NameFilter;
pub use name_rules::{
    NameCharset, NameProblem, NameRules, is_windows_device_name, name_problem, safe_name,
};
pub use operation::{Operation, OperationType, OutputKind, PluginOperation};
pub use partial_file::{
    is_partial_file_for, is_partial_location_allowed, is_upload_temp_file_name, partial_file_name,
    upload_temp_file_name,
};
pub use path_key::{loose_name_key, loose_path_key, path_contains, path_key};
pub use path_text::{decode_segment, encode_segment};
pub use plan::{Plan, PlanOrigin};
pub use plan_builder::{
    TransferKind, TransferPlanInput, build_create_folder_plan, build_create_folders_plan,
    build_delete_plan, build_rename_plan, build_transfer_plan,
};
pub use plan_template::{MAX_TEMPLATE_OPERATIONS, create_template_draft_job, materialize_template};
pub use plan_validator::{PlanValidationContext, validate_plan};
pub use plugin::{Plugin, PluginId, PluginSource, PluginStatus};
pub use plugin_form::{
    FormCheck, FormField, FormFieldKind, FormSchema, FormValue, FormValues, NumberField, TextField,
};
pub use rendition_size_policy::{
    PixelSize, RENDITION_BUCKETS, RenditionFormat, RenditionLimits, is_rendition_bucket,
    rendition_bucket_for,
};
pub use root::{Root, RootCapabilities};
pub use semver::{SemanticVersion, VersionRange, satisfies_range};
pub use step_intent::{
    EditMarks, FolderAtSource, IntendedStep, ItemMark, Proof, RecordedOutcome, RecordedStep,
    StepIntent, ended_outcome, is_same_item, looks_copied,
};
pub use upload_job::{
    MAX_UPLOAD_ITEMS, UploadConflictPolicy, UploadFileSpec, UploadInterruption, UploadRun,
    create_upload_job, upload_folders, upload_interrupted, upload_label,
};
pub use vfs_path::{MAX_MOUNT_DEPTH, MountSpec, RootKey, VfsPath};
