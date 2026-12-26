//! One function per JSON route. It reads the parts of the checked request, calls the use case and maps the
//! result.

mod core;
mod files;
mod jobs;
mod plans;
mod plugin_data;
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
use fdash_domain::{DomainError, JobId};
use fdash_json::WireText;
use futures_util::future::{BoxFuture, FutureExt as _};

use crate::dispatch::{Context, Input, Reply};
use crate::streams::is_stream_route;

/// What a handler answers.
pub type Handled = Result<Reply, DomainError>;
type Handler = for<'a> fn(&'a Context, Input) -> BoxFuture<'a, Handled>;

/// The handler of each JSON route of this crate.
macro_rules! handlers {
    ($($route:ident => $file:ident::$handler:ident),+ $(,)?) => {
        /// The handler of a JSON route. `None` for a stream route, and for one that a module serves
        /// (`crate::modules`): that nobody serves a route is found by a test of the server.
        pub(crate) fn handler(name: RouteName) -> Option<Handler> {
            match name {
                $(RouteName::$route => Some(|api, input| $file::$handler(api, input).boxed()),)+
                _ => None,
            }
        }
    };
}

handlers! {
    Health => core::health,
    Me => core::me,
    ListRoots => core::list_roots,

    GetRoot => files::get_root,
    ListMountProviders => files::list_mount_providers,
    OpenMount => files::open_mount,
    ListDirectory => files::list_directory,
    Stat => files::stat,
    ParsePath => files::parse_path,
    FileHints => renditions::file_hints,

    GetSettings => settings::get,
    UpdateSettings => settings::update,
    GetUserData => user_data::get,
    SaveUserDocument => user_data::save_document,
    SaveUserDataItem => user_data::save_item,
    DeleteUserDataItem => user_data::delete_item,

    TransferPlan => plans::transfer,
    MkdirPlan => plans::create_folder,
    FoldersPlan => plans::create_folders,
    RenamePlan => plans::rename,
    DeletePlan => plans::delete,
    GetPlan => plans::get,
    DiscardPlan => plans::discard,
    SubmitJob => plans::submit,

    CreateDraft => jobs::create_draft,
    AddToDraft => jobs::add_to_draft,
    PasteDraft => jobs::paste_draft,
    StartDraft => jobs::start_draft,
    ListJobs => jobs::list,
    GetJob => jobs::get,
    GetJobReport => jobs::report,
    CancelJob => jobs::cancel,
    AnswerJob => jobs::answer,
    ResumeJob => jobs::resume,
    RetryJob => jobs::retry,
    DiscardJob => jobs::discard,
    ClearFinishedJobs => jobs::clear_finished,
    CreateUploadJob => transfers::create_upload,
    CreateDownloadJob => transfers::create_download,

    ListPlugins => plugins::list,
    EnablePlugin => plugins::enable,
    DisablePlugin => plugins::disable,
    InvokePluginCommand => plugins::invoke_command,
    StartPluginTask => plugins::start_task,
    OpenPluginScreen => plugin_screens::open,
    SendScreenMessages => plugin_screens::send,
    ClosePluginScreen => plugin_screens::close,
    GetPluginData => plugin_data::get,
    SetPluginData => plugin_data::set,
    DeletePluginData => plugin_data::delete,
    ListPluginData => plugin_data::list,
    ConfirmPluginInstall => plugins::confirm_install,
    RemovePlugin => plugins::remove,
    CancelPluginChange => plugins::cancel_change,
    PluginFileUrl => plugins::file_url,
    PluginTextUrl => plugins::text_url,
    ListPluginSettings => plugin_settings::list,
    GetPluginSettings => plugin_settings::get,
    UpdatePluginSettings => plugin_settings::update,
    SubmitPluginForm => plugin_settings::submit_form,
    CancelPluginForm => plugin_settings::cancel_form,
    ComputePluginColumn => plugin_settings::compute_column,

    GetRestartState => system::restart_state,
    RequestRestart => system::request_restart,
    CancelRestart => system::cancel_restart,
}

/// Whether this crate serves the route itself, in bytes or in JSON. Every other one needs a module.
pub fn is_core_route(name: RouteName) -> bool {
    is_stream_route(name) || handler(name).is_some()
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
