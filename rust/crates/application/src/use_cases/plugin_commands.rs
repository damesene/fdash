//! Counterpart of `packages/application/src/use-cases/plugin-commands.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, JobId, UserIdentity, VfsPath};
use fdash_json::WireText;

use super::not_ported::not_ported;
use super::plan_checks::checked_plan;
use super::template_drafts::create_template_draft;
use super::{PluginFormView, UseCaseDeps};
use crate::JobView;
use crate::plugins::{MessageLevel, PendingForms, PluginCommandContext, ReportTable};
use crate::ports::StoredPlan;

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
        let input = (identity, plugin_id, command_id, context);
        // The body calls these two for the actions `SubmitPlan` and `CreateDraft`.
        let steps = (checked_plan, create_template_draft);
        let inputs = (&self.deps, &self.forms, input, steps);
        not_ported("InvokePluginCommand", inputs).await
    }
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
        not_ported("GetJobReport", (&self.deps, identity, id)).await
    }
}
