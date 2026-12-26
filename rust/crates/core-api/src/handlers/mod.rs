//! One function per JSON route. It reads the parts of the checked request, calls the use case and maps the
//! result.

mod core;
mod files;
mod jobs;
mod plans;
mod plugin_data;
mod plugin_repositories;
mod plugin_screens;
mod plugin_settings;
mod plugins;
mod renditions;
mod settings;
mod system;
mod transfers;
mod user_data;

use std::borrow::Cow;

use fdash_contracts::RouteName;
use fdash_domain::{DomainError, DomainErrorCode, JobId};
use fdash_json::WireText;
use futures_util::future::{BoxFuture, FutureExt as _, ready};

use crate::dispatch::{Context, Input, Reply};

type Handled = Result<Reply, DomainError>;

/// Runs the handler of a JSON route. A route of the contracts that is missing here does not compile.
pub(crate) fn handle(api: &Context, name: RouteName, input: Input) -> BoxFuture<'_, Handled> {
    match name {
        RouteName::Health => ready(Ok(core::health(api))).boxed(),
        RouteName::Me => ready(core::me(api, &input)).boxed(),
        RouteName::ListRoots => core::list_roots(api, input).boxed(),

        RouteName::GetRoot => files::get_root(api, input).boxed(),
        RouteName::ListMountProviders => files::list_mount_providers(api, input).boxed(),
        RouteName::OpenMount => files::open_mount(api, input).boxed(),
        RouteName::ListDirectory => files::list_directory(api, input).boxed(),
        RouteName::Stat => files::stat(api, input).boxed(),
        RouteName::ParsePath => ready(files::parse_path(input)).boxed(),
        RouteName::FileHints => renditions::file_hints(api, input).boxed(),

        RouteName::GetSettings => settings::get(api, input).boxed(),
        RouteName::UpdateSettings => settings::update(api, input).boxed(),
        RouteName::GetUserData => user_data::get(api, input).boxed(),
        RouteName::SaveUserDocument => user_data::save_document(api, input).boxed(),
        RouteName::SaveUserDataItem => user_data::save_item(api, input).boxed(),
        RouteName::DeleteUserDataItem => user_data::delete_item(api, input).boxed(),

        RouteName::TransferPlan => plans::transfer(api, input).boxed(),
        RouteName::MkdirPlan => plans::create_folder(api, input).boxed(),
        RouteName::FoldersPlan => plans::create_folders(api, input).boxed(),
        RouteName::RenamePlan => plans::rename(api, input).boxed(),
        RouteName::DeletePlan => plans::delete(api, input).boxed(),
        RouteName::GetPlan => plans::get(api, input).boxed(),
        RouteName::DiscardPlan => plans::discard(api, input).boxed(),
        RouteName::SubmitJob => plans::submit(api, input).boxed(),

        RouteName::CreateDraft => jobs::create_draft(api, input).boxed(),
        RouteName::AddToDraft => jobs::add_to_draft(api, input).boxed(),
        RouteName::PasteDraft => jobs::paste_draft(api, input).boxed(),
        RouteName::StartDraft => jobs::start_draft(api, input).boxed(),
        RouteName::ListJobs => jobs::list(api, input).boxed(),
        RouteName::GetJob => jobs::get(api, input).boxed(),
        RouteName::GetJobReport => jobs::report(api, input).boxed(),
        RouteName::CancelJob => jobs::cancel(api, input).boxed(),
        RouteName::AnswerJob => jobs::answer(api, input).boxed(),
        RouteName::ResumeJob => jobs::resume(api, input).boxed(),
        RouteName::RetryJob => jobs::retry(api, input).boxed(),
        RouteName::DiscardJob => jobs::discard(api, input).boxed(),
        RouteName::ClearFinishedJobs => jobs::clear_finished(api, input).boxed(),
        RouteName::CreateUploadJob => transfers::create_upload(api, input).boxed(),
        RouteName::CreateDownloadJob => transfers::create_download(api, input).boxed(),

        RouteName::ListPlugins => plugins::list(api, input).boxed(),
        RouteName::EnablePlugin => plugins::enable(api, input).boxed(),
        RouteName::DisablePlugin => plugins::disable(api, input).boxed(),
        RouteName::InvokePluginCommand => plugins::invoke_command(api, input).boxed(),
        RouteName::StartPluginTask => plugins::start_task(api, input).boxed(),
        RouteName::OpenPluginScreen => plugin_screens::open(api, input).boxed(),
        RouteName::SendScreenMessages => plugin_screens::send(api, input).boxed(),
        RouteName::ClosePluginScreen => plugin_screens::close(api, input).boxed(),
        RouteName::GetPluginData => plugin_data::get(api, input).boxed(),
        RouteName::SetPluginData => plugin_data::set(api, input).boxed(),
        RouteName::DeletePluginData => plugin_data::delete(api, input).boxed(),
        RouteName::ListPluginData => plugin_data::list(api, input).boxed(),
        RouteName::ConfirmPluginInstall => plugins::confirm_install(api, input).boxed(),
        RouteName::RemovePlugin => plugins::remove(api, input).boxed(),
        RouteName::CancelPluginChange => plugins::cancel_change(api, input).boxed(),
        RouteName::PluginFileUrl => plugins::file_url(api, input).boxed(),
        RouteName::PluginTextUrl => plugins::text_url(api, input).boxed(),
        RouteName::ListPluginSettings => plugin_settings::list(api, input).boxed(),
        RouteName::GetPluginSettings => plugin_settings::get(api, input).boxed(),
        RouteName::UpdatePluginSettings => plugin_settings::update(api, input).boxed(),
        RouteName::SubmitPluginForm => plugin_settings::submit_form(api, input).boxed(),
        RouteName::CancelPluginForm => plugin_settings::cancel_form(api, input).boxed(),
        RouteName::ComputePluginColumn => plugin_settings::compute_column(api, input).boxed(),

        RouteName::ListPluginRepositories => plugin_repositories::list(api, input).boxed(),
        RouteName::RefreshPluginRepository => plugin_repositories::refresh(api, input).boxed(),
        RouteName::DownloadPlugin => plugin_repositories::download(api, input).boxed(),

        RouteName::GetRestartState => system::restart_state(api, input).boxed(),
        RouteName::RequestRestart => system::request_restart(api, input).boxed(),
        RouteName::CancelRestart => system::cancel_restart(api, input).boxed(),

        RouteName::ListDirectoryParts
        | RouteName::Content
        | RouteName::CapabilityContent
        | RouteName::RenditionContent
        | RouteName::TextLines
        | RouteName::TextMatches
        | RouteName::Upload
        | RouteName::SendUploadFile
        | RouteName::DownloadJob
        | RouteName::InstallPlugin
        | RouteName::PluginAsset => {
            let message = format!("The route {} answers with a stream", name.as_str());
            ready(Err(DomainError::new(DomainErrorCode::Unsupported, message))).boxed()
        }
    }
}

/// A job id of the contracts, whose schema allows the same texts as the domain.
pub(crate) fn job_id(id: &str) -> Result<JobId, DomainError> {
    JobId::parse(id)
}

/// A text that names something of the core. One with a lone surrogate names nothing: it stays a text
/// that no id equals.
fn name(text: &WireText) -> Cow<'_, str> {
    text.to_string_lossy()
}
