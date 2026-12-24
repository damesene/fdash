//! Counterpart of `packages/domain/src/plan-template.ts`.
//!
//! Plan templates (ADR-0027, owner decision 2026-12-21): a plugin's command creates a job that waits
//! for Start, like a clipboard draft; Start runs its operations as a plan into the folder shown
//! then. The template is general: any plugin, any of its operations, outputs named below the folder
//! chosen at Start. It is used up by its first start, like a clipboard draft.

use std::sync::Arc;

use fdash_json::is_space;

use crate::errors::{DomainError, count};
use crate::ids::PlanId;
use crate::job::{Job, JobDraft, JobKind, JobStatus, NewJob, PlanTemplateDraft, TemplateOperation};
use crate::job_factory::MAX_DRAFT_SOURCES;
use crate::job_label::JobLabel;
use crate::operation::{Operation, PluginOperation};
use crate::plan::{Plan, PlanOrigin};
use crate::vfs_path::VfsPath;

/// Most operations a template holds, like the sources of a clipboard draft.
pub const MAX_TEMPLATE_OPERATIONS: usize = MAX_DRAFT_SOURCES;

/// A new job holding a plan template and waiting for Start; its label is the plugin's, with the
/// template's title. `command_id` is the plugin command that created it, when known (for the label).
pub fn create_template_draft_job(
    new: NewJob,
    template: PlanTemplateDraft,
    command_id: Option<String>,
) -> Result<Job, DomainError> {
    let operations = template.operations.len();
    if operations == 0 {
        return Err(DomainError::validation(
            "A job waiting for Start needs at least one operation",
        ));
    }
    if operations > MAX_TEMPLATE_OPERATIONS {
        return Err(DomainError::validation(format!(
            "A job waiting for Start holds at most {MAX_TEMPLATE_OPERATIONS} operations"
        ))
        .with_details([
            ("limit", count(MAX_TEMPLATE_OPERATIONS)),
            ("count", count(operations)),
        ]));
    }
    let blank = |title: &str| title.chars().all(is_space);
    if template.title.as_str().is_some_and(blank) {
        return Err(DomainError::validation(
            "A job waiting for Start needs a title",
        ));
    }
    let label = JobLabel::Plugin {
        plugin_id: template.plugin_id.clone(),
        command_id,
        title: template.title.clone(),
        items: None,
    };
    Ok(Job {
        draft: Some(Arc::new(JobDraft::PlanTemplate(template))),
        ..new.create(JobKind::Plan, JobStatus::Draft, label)
    })
}

/// The plan Start runs: the template's operations as operations of its plugin, each output resolved
/// below `target_dir`. The plan is validated by the caller like any plugin plan.
pub fn materialize_template(
    template: &PlanTemplateDraft,
    id: PlanId,
    target_dir: &VfsPath,
) -> Plan {
    let materialize = |operation: &TemplateOperation| {
        let outputs = operation.declared_outputs.iter();
        Operation::Plugin(PluginOperation {
            plugin_id: template.plugin_id.clone(),
            operation_id: operation.operation_id.clone(),
            input: operation.input.clone(),
            inputs: operation.inputs.clone(),
            declared_outputs: outputs.map(|names| target_dir.descendant(names)).collect(),
        })
    };
    Plan {
        id,
        title: template.title.clone(),
        origin: PlanOrigin::Plugin {
            plugin_id: template.plugin_id.clone(),
        },
        operations: template.operations.iter().map(materialize).collect(),
        conflict_policy: template.conflict_policy,
    }
}
