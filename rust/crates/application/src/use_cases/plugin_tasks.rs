//! Starts the tasks of plugins: for a command, and for a plugin's page (ADR-0045).

use fdash_domain::{
    DomainError, DomainErrorCode, JobId, JobLabel, JobTask, NewJob, UserIdentity,
    create_plugin_task_job,
};
use fdash_json::{Json, WireText};

use super::UseCaseDeps;
use crate::JobView;
use crate::plugins::PluginView;
use crate::ports::AccessAction;

/// The capability a plugin declares for pages that run its tasks (ADR-0020, ADR-0045).
const FRAME_TASKS_CAPABILITY: &str = "frame.tasks";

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
    identity: &UserIdentity,
    task: NewPluginTask<'_>,
    label: JobLabel,
) -> Result<JobView, DomainError> {
    let new = NewJob {
        id: JobId::parse(&deps.ids.next())?,
        owner_id: identity.id.clone(),
        now: deps.clock.now(),
    };
    let plugin = &task.plugin.plugin;
    let task = JobTask {
        plugin_id: plugin.id.as_str().to_owned(),
        task_name: task.task_name,
        input: task.input,
        plugin_version: plugin.version.clone(),
        is_quiet: task.is_quiet,
    };
    let job = create_plugin_task_job(new, task, label);
    Ok(deps.scheduler.submit(job).await?.into())
}

use_case! {
    /// Starts a task of a plugin for one of its pages (ADR-0045), as a quiet job. Only for an enabled plugin
    /// that declares `frame.tasks`. The input is the plugin's own matter; without a title the job is named
    /// after the plugin.
    StartPluginTask
}

impl StartPluginTask {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        task_name: String,
        input: Json,
        title: Option<WireText>,
    ) -> Result<JobView, DomainError> {
        let deps = &self.deps;
        let action = AccessAction::Control;
        deps.check_plugin(identity, action, plugin_id).await?;
        let plugin = deps.active_plugin(plugin_id).await?;
        let mut capabilities = plugin.capabilities.iter();
        if !capabilities.any(|declared| declared == FRAME_TASKS_CAPABILITY) {
            let message = format!(
                "A page of plugin '{plugin_id}' started a task without declaring '{FRAME_TASKS_CAPABILITY}'"
            );
            let error = DomainError::new(DomainErrorCode::PluginError, message);
            return Err(error.with_details([("pluginId", plugin_id.into())]));
        }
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
        start_plugin_task(deps, identity, task, label).await
    }
}
