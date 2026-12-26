//! Every use case of the core, built from the same dependencies.

use std::sync::Arc;

use super::{
    AddToDraft, AnswerJob, CancelJob, CancelPluginChange, CancelPluginForm, CancelRestart,
    ClearFinishedJobs, ClosePluginScreen, ComputePluginColumn, ConfirmPluginInstall,
    CreateDownloadJob, CreateDraft, CreateFileUrl, CreateTextUrl, CreateUploadJob,
    DeleteUserDataItem, DisablePlugin, DiscardJob, DiscardPlan, EnablePlugin, GetFileHints, GetJob,
    GetJobReport, GetPlan, GetPluginSettings, GetRestartState, GetRoot, GetSettings, GetUserData,
    InvokePluginCommand, ListDirectory, ListDirectoryParts, ListJobs, ListMountProviders,
    ListPluginSettings, ListPlugins, ListRoots, OpenDownload, OpenMount, OpenPluginScreen,
    PasteDraft, PreparePlan, ReadContent, ReadContentByCapability, ReadPluginAsset, ReadRendition,
    ReadTextLines, ReadTextMatches, RemovePlugin, RequestRestart, ResumeJob, RetryJob,
    SaveUserDataItem, SaveUserDocument, SendScreenMessages, SendUploadFile, StagePluginInstall,
    StartDraft, StartPluginTask, StatEntry, SubmitPlan, SubmitPluginForm, UpdatePluginSettings,
    UpdateSettings, UploadFile, UseCaseDeps, UsePluginData,
};
use crate::plugins::PendingForms;
use crate::renditions::RenditionRenderer;
use crate::text_scans::TextScans;

/// Every use case of the core, built from the same dependencies. Transports reach use cases only through
/// this object. The access test takes it apart without `..`, so a new use case does not compile until it
/// has a probe that proves it asks the `AccessPolicy`.
#[derive(Debug, Clone)]
pub struct UseCases {
    pub list_roots: ListRoots,
    pub get_root: GetRoot,
    pub list_mount_providers: ListMountProviders,
    pub open_mount: OpenMount,
    pub list_directory: ListDirectory,
    pub list_directory_parts: ListDirectoryParts,
    pub stat_entry: StatEntry,
    pub read_content: Arc<ReadContent>,
    pub get_settings: GetSettings,
    pub update_settings: UpdateSettings,
    pub get_user_data: GetUserData,
    pub save_user_document: SaveUserDocument,
    pub save_user_data_item: SaveUserDataItem,
    pub delete_user_data_item: DeleteUserDataItem,
    pub prepare_plan: PreparePlan,
    pub get_plan: GetPlan,
    pub discard_plan: DiscardPlan,
    pub submit_plan: SubmitPlan,
    pub list_jobs: ListJobs,
    pub get_job: GetJob,
    pub cancel_job: CancelJob,
    pub answer_job: AnswerJob,
    pub resume_job: ResumeJob,
    pub retry_job: RetryJob,
    pub discard_job: DiscardJob,
    pub clear_finished_jobs: ClearFinishedJobs,
    pub create_draft: CreateDraft,
    pub add_to_draft: AddToDraft,
    pub paste_draft: PasteDraft,
    pub start_draft: StartDraft,
    pub upload_file: Arc<UploadFile>,
    pub create_upload_job: CreateUploadJob,
    pub send_upload_file: SendUploadFile,
    pub create_download_job: CreateDownloadJob,
    pub open_download: OpenDownload,
    pub list_plugins: ListPlugins,
    pub enable_plugin: EnablePlugin,
    pub disable_plugin: DisablePlugin,
    pub stage_plugin_install: StagePluginInstall,
    pub confirm_plugin_install: ConfirmPluginInstall,
    pub remove_plugin: RemovePlugin,
    pub cancel_plugin_change: CancelPluginChange,
    pub invoke_plugin_command: Arc<InvokePluginCommand>,
    pub start_plugin_task: StartPluginTask,
    pub open_plugin_screen: OpenPluginScreen,
    pub send_screen_messages: SendScreenMessages,
    pub close_plugin_screen: ClosePluginScreen,
    pub use_plugin_data: UsePluginData,
    pub compute_plugin_column: Arc<ComputePluginColumn>,
    pub get_file_hints: Arc<GetFileHints>,
    pub read_rendition: ReadRendition,
    pub submit_plugin_form: SubmitPluginForm,
    pub cancel_plugin_form: CancelPluginForm,
    pub get_job_report: GetJobReport,
    pub read_plugin_asset: ReadPluginAsset,
    pub create_file_url: CreateFileUrl,
    pub read_content_by_capability: ReadContentByCapability,
    pub create_text_url: CreateTextUrl,
    pub read_text_lines: ReadTextLines,
    pub read_text_matches: ReadTextMatches,
    pub list_plugin_settings: ListPluginSettings,
    pub get_plugin_settings: GetPluginSettings,
    pub update_plugin_settings: UpdatePluginSettings,
    pub get_restart_state: GetRestartState,
    pub request_restart: RequestRestart,
    pub cancel_restart: CancelRestart,
}

impl UseCases {
    pub fn new(deps: UseCaseDeps) -> Self {
        let deps = Arc::new(deps);
        // One writer of uploaded files: it knows the temporary files of uploads in progress.
        let upload_file = Arc::new(UploadFile::new(&deps));
        let read_content = Arc::new(ReadContent::new(&deps));
        // Plugin forms waiting for their answers (in memory), and the command runner they answer to.
        let (clock, ids) = (Arc::clone(&deps.clock), Arc::clone(&deps.ids));
        let forms = Arc::new(PendingForms::new(clock, ids));
        let invoke_plugin_command = Arc::new(InvokePluginCommand::new(&deps, &forms));
        // One renderer: it serialises renders per plugin and shares a render between equal requests.
        let renditions = Arc::new(RenditionRenderer::new(&deps));
        // One set of scans: it limits how many run and remembers the lines they counted.
        let text_scans = Arc::new(TextScans::new(Arc::clone(&deps.text_scanner)));
        Self {
            list_roots: ListRoots::new(&deps),
            get_root: GetRoot::new(&deps),
            list_mount_providers: ListMountProviders::new(&deps),
            open_mount: OpenMount::new(&deps),
            list_directory: ListDirectory::new(&deps),
            list_directory_parts: ListDirectoryParts::new(&deps),
            stat_entry: StatEntry::new(&deps),
            get_settings: GetSettings::new(&deps),
            update_settings: UpdateSettings::new(&deps),
            get_user_data: GetUserData::new(&deps),
            save_user_document: SaveUserDocument::new(&deps),
            save_user_data_item: SaveUserDataItem::new(&deps),
            delete_user_data_item: DeleteUserDataItem::new(&deps),
            prepare_plan: PreparePlan::new(&deps),
            get_plan: GetPlan::new(&deps),
            discard_plan: DiscardPlan::new(&deps),
            submit_plan: SubmitPlan::new(&deps),
            list_jobs: ListJobs::new(&deps),
            get_job: GetJob::new(&deps),
            cancel_job: CancelJob::new(&deps),
            answer_job: AnswerJob::new(&deps),
            resume_job: ResumeJob::new(&deps),
            retry_job: RetryJob::new(&deps),
            discard_job: DiscardJob::new(&deps),
            clear_finished_jobs: ClearFinishedJobs::new(&deps),
            create_draft: CreateDraft::new(&deps),
            add_to_draft: AddToDraft::new(&deps),
            paste_draft: PasteDraft::new(&deps),
            start_draft: StartDraft::new(&deps),
            create_upload_job: CreateUploadJob::new(&deps),
            send_upload_file: SendUploadFile::new(&deps, &upload_file),
            create_download_job: CreateDownloadJob::new(&deps),
            open_download: OpenDownload::new(&deps),
            list_plugins: ListPlugins::new(&deps),
            enable_plugin: EnablePlugin::new(&deps),
            disable_plugin: DisablePlugin::new(&deps),
            stage_plugin_install: StagePluginInstall::new(&deps),
            confirm_plugin_install: ConfirmPluginInstall::new(&deps),
            remove_plugin: RemovePlugin::new(&deps),
            cancel_plugin_change: CancelPluginChange::new(&deps),
            start_plugin_task: StartPluginTask::new(&deps),
            open_plugin_screen: OpenPluginScreen::new(&deps),
            send_screen_messages: SendScreenMessages::new(&deps),
            close_plugin_screen: ClosePluginScreen::new(&deps),
            use_plugin_data: UsePluginData::new(&deps),
            compute_plugin_column: Arc::new(ComputePluginColumn::new(&deps)),
            get_file_hints: Arc::new(GetFileHints::new(&deps, &renditions)),
            read_rendition: ReadRendition::new(&deps, &renditions),
            submit_plugin_form: SubmitPluginForm::new(&deps, &forms, &invoke_plugin_command),
            cancel_plugin_form: CancelPluginForm::new(&deps, &forms),
            get_job_report: GetJobReport::new(&deps),
            read_plugin_asset: ReadPluginAsset::new(&deps),
            create_file_url: CreateFileUrl::new(&deps),
            read_content_by_capability: ReadContentByCapability::new(&deps, &read_content),
            create_text_url: CreateTextUrl::new(&deps),
            read_text_lines: ReadTextLines::new(&deps, &text_scans),
            read_text_matches: ReadTextMatches::new(&deps, &text_scans),
            list_plugin_settings: ListPluginSettings::new(&deps),
            get_plugin_settings: GetPluginSettings::new(&deps),
            update_plugin_settings: UpdatePluginSettings::new(&deps),
            get_restart_state: GetRestartState::new(&deps),
            request_restart: RequestRestart::new(&deps),
            cancel_restart: CancelRestart::new(&deps),
            read_content,
            upload_file,
            invoke_plugin_command,
        }
    }
}
