//! Counterpart of `packages/application/src/use-cases/plugin-commands.ts`.

use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, JobId, JobLabel, JobTask, NewJob, PlanId, UserIdentity, VfsPath,
    create_plugin_task_job, label_items,
};
use fdash_json::{Json, WireText};

use super::plan_checks::checked_plan;
use super::plugin_forms::open_plugin_form;
use super::template_drafts::{TemplateOrigin, create_template_draft};
use super::{PluginFormView, UseCaseDeps};
use crate::JobView;
use crate::plugins::{
    MessageLevel, PendingForms, PluginAction, PluginCommandContext, PluginCommandDeclaration,
    PluginPlanDraft, PluginPlanTemplate, PluginView, ReportTable, plugin_plan,
};
use crate::ports::{AccessAction, AccessResource, InvokeCommand, StoredPlan};

/// The capability a plugin declares to create jobs that wait for Start (ADR-0020, ADR-0027).
const JOB_DRAFTS_CAPABILITY: &str = "jobs.drafts";

/// What the client does after a plugin command (brief 8.5), with the core's part already done.
#[derive(Debug, Clone, PartialEq)]
pub enum PluginCommandOutcome {
    None,
    Message {
        level: MessageLevel,
        text: WireText,
    },
    /// The task was started as a job.
    Task(Box<JobView>),
    /// The plan was validated and stored; the client shows the preview and submits it.
    Plan(StoredPlan),
    OpenPath(VfsPath),
    /// A job that waits for Start was created (ADR-0027); it shows on the jobs bar.
    Draft(Box<JobView>),
    /// The client shows the form and sends the answer (`SubmitPluginForm`).
    Form(PluginFormView),
}

/// Runs a command a plugin contributes (brief 8.5, 9 `POST /plugins/:id/commands/:commandId`) and does
/// the core's part of its action: a task becomes a queued plugin task job, a plan is checked and stored
/// for the preview (never run without the user's confirmation), a plan template becomes a job waiting
/// for Start (only for a plugin declaring `jobs.drafts`), a path to open must be readable, a form waits
/// for its answer (`SubmitPluginForm`). Only enabled plugins and commands their manifest declares can
/// run.
#[derive(Debug, Clone)]
pub struct InvokePluginCommand {
    deps: Arc<UseCaseDeps>,
    forms: Arc<PendingForms>,
}

/// A command that ran, for the action it answered.
struct Invoked<'a> {
    identity: &'a UserIdentity,
    plugin: &'a PluginView,
    command: &'a PluginCommandDeclaration,
    context: &'a PluginCommandContext,
}

impl InvokePluginCommand {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, forms: &Arc<PendingForms>) -> Self {
        Self {
            deps: Arc::clone(deps),
            forms: Arc::clone(forms),
        }
    }

    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        command_id: &str,
        context: PluginCommandContext,
    ) -> Result<PluginCommandOutcome, DomainError> {
        let deps = &self.deps;
        deps.check_plugin(identity, AccessAction::Control, plugin_id)
            .await?;
        for path in &context.selection {
            deps.check_path(identity, AccessAction::Read, path).await?;
        }
        let plugin = deps.plugins.get(plugin_id).await?;
        if !plugin.plugin.is_active() {
            let message = format!("Plugin '{plugin_id}' is not enabled");
            let status = plugin.plugin.status.as_str().into();
            let details = [("pluginId", plugin_id.into()), ("status", status)];
            let error = DomainError::new(DomainErrorCode::PluginError, message);
            return Err(error.with_details(details));
        }
        let mut commands = plugin.commands.iter();
        let command = commands.find(|command| command.id == command_id);
        let command = command.ok_or_else(|| {
            let message = format!("Plugin '{plugin_id}' has no command '{command_id}'");
            about(DomainErrorCode::NotFound, message, plugin_id)
        })?;
        let invoke = InvokeCommand {
            command_id: command_id.to_owned(),
            context: context.clone(),
        };
        let hosts = &deps.plugin_hosts;
        let action = hosts.call(plugin_id, invoke, identity).await?;
        let invoked = Invoked {
            identity,
            plugin: &plugin,
            command,
            context: &context,
        };
        self.perform(&invoked, action).await
    }

    /// The core's part of a command's action.
    async fn perform(
        &self,
        invoked: &Invoked<'_>,
        action: PluginAction,
    ) -> Result<PluginCommandOutcome, DomainError> {
        Ok(match action {
            PluginAction::None => PluginCommandOutcome::None,
            PluginAction::ShowMessage { level, text } => {
                PluginCommandOutcome::Message { level, text }
            }
            PluginAction::OpenPath(path) => {
                let (deps, identity) = (&self.deps, invoked.identity);
                deps.check_path(identity, AccessAction::Read, &path).await?;
                PluginCommandOutcome::OpenPath(path)
            }
            PluginAction::OpenForm(request) => {
                let Invoked {
                    identity,
                    plugin,
                    context,
                    ..
                } = *invoked;
                let form = open_plugin_form(&self.forms, identity, plugin, request, context)?;
                PluginCommandOutcome::Form(form)
            }
            PluginAction::SubmitPlan(draft) => {
                PluginCommandOutcome::Plan(self.store_plan(invoked, draft).await?)
            }
            PluginAction::CreateDraft(template) => {
                let draft = self.create_draft(invoked, template).await?;
                PluginCommandOutcome::Draft(Box::new(draft))
            }
            PluginAction::StartTask {
                task_id,
                input,
                label,
            } => {
                let job = self.start_task(invoked, task_id, input, label).await?;
                PluginCommandOutcome::Task(Box::new(job))
            }
        })
    }

    /// Makes the plugin's plan a pending plan of the user, after the checks of a core plan.
    async fn store_plan(
        &self,
        invoked: &Invoked<'_>,
        draft: PluginPlanDraft,
    ) -> Result<StoredPlan, DomainError> {
        let (deps, identity) = (&self.deps, invoked.identity);
        let id = PlanId::parse(&deps.ids.next())?;
        let plan = plugin_plan(id, invoked.plugin_id().to_owned(), draft);
        let plan = checked_plan(deps, identity, plan).await?;
        Ok(deps.plans.put(plan, &identity.id).await)
    }

    async fn create_draft(
        &self,
        invoked: &Invoked<'_>,
        template: PluginPlanTemplate,
    ) -> Result<JobView, DomainError> {
        let plugin_id = invoked.plugin_id();
        let mut capabilities = invoked.plugin.capabilities.iter();
        if !capabilities.any(|declared| declared == JOB_DRAFTS_CAPABILITY) {
            let message = format!(
                "Plugin '{plugin_id}' created a waiting job without declaring '{JOB_DRAFTS_CAPABILITY}'"
            );
            return Err(about(DomainErrorCode::PluginError, message, plugin_id));
        }
        let origin = TemplateOrigin {
            plugin_id,
            version: &invoked.plugin.plugin.version,
            command_id: Some(&invoked.command.id),
        };
        create_template_draft(&self.deps, invoked.identity, origin, template).await
    }

    async fn start_task(
        &self,
        invoked: &Invoked<'_>,
        task_name: String,
        input: Json,
        title: Option<WireText>,
    ) -> Result<JobView, DomainError> {
        let deps = &self.deps;
        let new = NewJob {
            id: JobId::parse(&deps.ids.next())?,
            owner_id: invoked.identity.id.clone(),
            now: deps.clock.now(),
        };
        let task = JobTask {
            plugin_id: invoked.plugin_id().to_owned(),
            task_name,
            input,
            plugin_version: invoked.plugin.plugin.version.clone(),
        };
        let job = create_plugin_task_job(new, task, invoked.task_label(title));
        Ok(deps.scheduler.submit(job).await?.into())
    }
}

impl Invoked<'_> {
    fn plugin_id(&self) -> &str {
        self.plugin.plugin.id.as_str()
    }

    /// A plugin task's label: the plugin's own title for the task, else its command's title from the
    /// manifest with the selection the command ran on.
    fn task_label(&self, title: Option<WireText>) -> JobLabel {
        let selection = &self.context.selection;
        let names_selection = title.is_some() || selection.is_empty();
        JobLabel::Plugin {
            plugin_id: self.plugin_id().to_owned(),
            command_id: Some(self.command.id.clone()),
            title: title.unwrap_or_else(|| self.command.title.clone()),
            items: (!names_selection).then(|| label_items(selection.iter())),
        }
    }
}

fn about(code: DomainErrorCode, message: String, plugin_id: &str) -> DomainError {
    DomainError::new(code, message).with_details([("pluginId", plugin_id.into())])
}

use_case! {
    /// The report a plugin task produced (brief 8.6), for its owner only.
    GetJobReport
}

impl GetJobReport {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<ReportTable, DomainError> {
        let deps = &self.deps;
        let owner_id = deps.jobs.get(id).await?.owner_id;
        let is_own = owner_id == identity.id;
        let resource = AccessResource::Job {
            job_id: id.clone(),
            owner_id,
        };
        let access = &deps.access;
        access.check(identity, AccessAction::Read, resource).await?;
        if !is_own {
            return Err(DomainError::new(DomainErrorCode::NotFound, "Job not found")
                .with_details([("jobId", id.as_str().into())]));
        }
        deps.jobs.report(id).await
    }
}
