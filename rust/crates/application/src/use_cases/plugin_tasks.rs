//! Starts the tasks of plugins: for a command, and for a plugin's page (ADR-0045).

use fdash_domain::{
    DomainError, DomainErrorCode, JobId, JobLabel, JobTask, NewJob, create_plugin_task_job,
};
use fdash_json::{Json, WireText, from_integer};

use super::UseCaseDeps;
use super::plugin_screens::SCREENS;
use crate::JobView;
use crate::plugins::{PluginCaller, PluginView};
use crate::ports::AccessAction;

/// The capability a plugin declares for pages that run its tasks (ADR-0020, ADR-0045).
const FRAME_TASKS: &str = "frame.tasks";

/// What a page may give a task, as the contracts tell plugins (`TASK_INPUT_MAX_BYTES`,
/// `CHECKED_JSON_MAX_DEPTH`; a test of the core API compares them): the most bytes of its JSON text in
/// UTF-8, and the most lists and objects inside each other.
pub const MAX_TASK_INPUT_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_TASK_INPUT_LEVELS: usize = 32;

/// A task to start, by whatever asked for it.
pub(super) struct NewPluginTask<'a> {
    pub(super) plugin: &'a PluginView,
    pub(super) task_name: String,
    pub(super) input: Json,
    pub(super) is_quiet: bool,
}

/// Queues the job of a plugin's task.
pub(super) async fn start_plugin_task(
    deps: &UseCaseDeps,
    caller: &PluginCaller,
    task: NewPluginTask<'_>,
    label: JobLabel,
) -> Result<JobView, DomainError> {
    let new = NewJob {
        id: JobId::parse(&deps.ids.next())?,
        owner_id: caller.identity.id.clone(),
        now: deps.clock.now(),
    };
    let plugin = &task.plugin.plugin;
    let task = JobTask {
        plugin_id: plugin.id.as_str().to_owned(),
        task_name: task.task_name,
        input: task.input,
        plugin_version: plugin.version.clone(),
        is_quiet: task.is_quiet,
        device: caller.device,
    };
    let job = create_plugin_task_job(new, task, label);
    Ok(deps.scheduler.submit(job).await?.into())
}

use_case! {
    /// Starts a task of a plugin for one of its pages (ADR-0045), as a quiet job. Only for an enabled plugin
    /// that declares `frame.tasks` or `screens`. Of the input only its size and depth are checked; without a
    /// title the job is named after the plugin.
    StartPluginTask
}

impl StartPluginTask {
    pub async fn execute(
        &self,
        caller: &PluginCaller,
        plugin_id: &str,
        task_name: String,
        input: Json,
        title: Option<WireText>,
    ) -> Result<JobView, DomainError> {
        let (deps, identity) = (&self.deps, &caller.identity);
        let action = AccessAction::Control;
        deps.check_plugin(identity, action, plugin_id).await?;
        let plugin = deps
            .plugin_of_page(plugin_id, &[FRAME_TASKS, SCREENS])
            .await?;
        check_input(&input)?;
        let label = JobLabel::Plugin {
            plugin_id: plugin_id.to_owned(),
            command_id: None,
            title: title.unwrap_or_else(|| plugin.name.clone()),
            items: None,
        };
        let task = NewPluginTask {
            plugin: &plugin,
            task_name,
            input,
            is_quiet: true,
        };
        start_plugin_task(deps, caller, task, label).await
    }
}

/// The browser and the SDK check the same before they ask, but a request need not come from them.
fn check_input(input: &Json) -> Result<(), DomainError> {
    if !is_within(input, MAX_TASK_INPUT_LEVELS) {
        let message =
            format!("The task's input is nested more than {MAX_TASK_INPUT_LEVELS} levels deep");
        return Err(refused(message, "maxLevels", MAX_TASK_INPUT_LEVELS));
    }
    if input.to_text().len() > MAX_TASK_INPUT_BYTES {
        let message = format!("The task's input has more than {MAX_TASK_INPUT_BYTES} bytes");
        return Err(refused(message, "maxBytes", MAX_TASK_INPUT_BYTES));
    }
    Ok(())
}

/// Whether at most `levels` lists and objects are inside each other. It goes no deeper than that.
fn is_within(value: &Json, levels: usize) -> bool {
    let inner = levels.checked_sub(1);
    match value {
        Json::List(items) => {
            inner.is_some_and(|inner| items.iter().all(|item| is_within(item, inner)))
        }
        Json::Object(fields) => {
            inner.is_some_and(|inner| fields.iter().all(|(_, field)| is_within(field, inner)))
        }
        _ => true,
    }
}

fn refused(message: String, name: &str, most: usize) -> DomainError {
    let most = Json::Number(from_integer(i64::try_from(most).unwrap_or(i64::MAX)));
    DomainError::new(DomainErrorCode::ValidationError, message).with_details([(name, most)])
}
