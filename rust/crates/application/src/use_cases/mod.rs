//! The use cases: one struct for each, with `execute`. They share one `UseCaseDeps`; `GetRoot` and
//! `StatEntry` show the form.

/// A use case that needs nothing but the shared dependencies: its struct and its constructor.
macro_rules! use_case {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(Debug, Clone)]
        pub struct $name {
            deps: std::sync::Arc<crate::use_cases::UseCaseDeps>,
        }

        impl $name {
            pub(super) fn new(deps: &std::sync::Arc<crate::use_cases::UseCaseDeps>) -> Self {
                let deps = std::sync::Arc::clone(deps);
                Self { deps }
            }
        }
    };
}

mod catalog;
mod create_upload_job;
mod deps;
mod download_jobs;
mod drafts;
mod file_capability;
mod file_hint_types;
mod file_hints;
mod get_root;
mod get_settings;
mod job_control;
mod job_queries;
mod list_directory;
mod list_directory_parts;
mod list_roots;
mod mounts;
mod pending_plans;
mod plan_checks;
mod plugin_columns;
mod plugin_commands;
mod plugin_data;
mod plugin_forms;
mod plugin_packages;
mod plugin_pages;
mod plugin_repositories;
mod plugin_screens;
mod plugin_settings;
mod plugin_tasks;
mod plugins;
mod prepare_plan;
mod read_access;
mod read_content;
mod read_rendition;
mod restart;
mod retry_job;
mod send_upload_file;
mod start_draft;
mod stat_entry;
mod submit_plan;
mod template_drafts;
mod text_scans;
mod update_settings;
mod upload_file;
mod upload_target;
mod user_data_store;

pub use catalog::UseCases;
pub use create_upload_job::{CreateUploadJob, CreateUploadOutcome};
pub use deps::{UseCaseDeps, UseCaseLimits};
pub use download_jobs::{CreateDownloadJob, DownloadRequest, OpenDownload};
pub use drafts::{AddToDraft, CreateDraft, PasteDraft};
pub use file_capability::{FILE_URL_SECONDS, FileUrlGrant};
pub use file_hint_types::{
    FileHint, FileHintError, FileHintRequest, ProbedType, RenditionFacts, RenditionHint,
    RenditionLink,
};
pub use file_hints::{GetFileHints, MAX_FILE_HINTS};
pub use get_root::GetRoot;
pub use get_settings::GetSettings;
pub use job_control::{AnswerJob, CancelJob, ClearFinishedJobs, DiscardJob, ResumeJob};
pub use job_queries::{GetJob, ListJobs};
pub use list_directory::{ListDirectory, ListDirectoryOptions};
pub use list_directory_parts::ListDirectoryParts;
pub use list_roots::ListRoots;
pub use mounts::{ListMountProviders, MountProviderChoice, MountProviderChoices, OpenMount};
pub use pending_plans::{DiscardPlan, GetPlan};
pub(crate) use plan_checks::{PlanChecks, check_plan};
pub use plugin_columns::{ComputePluginColumn, MAX_COLUMN_BATCH, PluginColumnValue};
pub use plugin_commands::{GetJobReport, InvokePluginCommand, PluginCommandOutcome};
pub use plugin_data::{PageStoreRequest, UsePluginData};
pub use plugin_forms::{CancelPluginForm, PluginFormView, SubmitPluginForm};
pub use plugin_packages::{
    CancelPluginChange, ConfirmPluginInstall, PluginChange, RemovePlugin, StagePluginInstall,
};
pub use plugin_pages::{CreateFileUrl, ReadContentByCapability, ReadPluginAsset};
pub use plugin_repositories::{
    DownloadPlugin, ListPluginRepositories, RefreshPluginRepository, RepositoryListing,
};
pub use plugin_screens::{ClosePluginScreen, OpenPluginScreen, SendScreenMessages};
pub use plugin_settings::{
    GetPluginSettings, ListPluginSettings, PluginSettingsView, UpdatePluginSettings,
};
pub use plugin_tasks::{MAX_TASK_INPUT_BYTES, MAX_TASK_INPUT_LEVELS, StartPluginTask};
pub use plugins::{DisablePlugin, EnablePlugin, ListPlugins, PluginList};
pub use prepare_plan::{PlanRequest, PreparePlan};
pub use read_content::{ChooseRange, ContentRange, FileContent, ReadContent};
pub use read_rendition::{ReadRendition, RenditionContent};
pub use restart::{CancelRestart, GetRestartState, RequestRestart};
pub use retry_job::RetryJob;
pub use send_upload_file::SendUploadFile;
pub use start_draft::StartDraft;
pub use stat_entry::StatEntry;
pub use submit_plan::{PlanChoices, SubmitPlan};
pub use text_scans::{
    CreateTextUrl, ReadTextLines, ReadTextMatches, TextFinding, TextLineFound, TextQuery,
};
pub use update_settings::UpdateSettings;
pub use upload_file::{UploadConflict, UploadFile, UploadRequest};
pub use user_data_store::{
    DeleteUserDataItem, GetUserData, SaveUserDataItem, SaveUserDocument, UserDataContent,
};
