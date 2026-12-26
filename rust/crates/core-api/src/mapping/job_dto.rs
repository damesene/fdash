//! Jobs and their reports as the API answers them.

use fdash_application::plugins::{ColumnType, ReportCell, ReportTable};
use fdash_application::{JobQuestion, JobView};
use fdash_contracts::{
    CreateDraftRequestKind, JobDraftDto, JobDraftPlanTemplate, JobDraftPlanTemplateOperationsItem,
    JobDraftTransfer, JobDto, JobKind as JobKindDto, JobNotResumable, JobReportDto, JobStatusDto,
    JobTask as JobTaskDto, ReportCellValue, ReportColumn, ReportColumnKind,
};
use fdash_domain::{ClipboardMode, Job, JobDraft, JobKind, JobStatus, JobTask, TemplateOperation};

use super::values::{map_values, timestamp};
use crate::wire::{
    clipboard_mode_to_dto, conflict_policy_to_dto, error_to_dto, label_to_dto, plan_to_dto,
    progress_to_dto, question_to_dto, result_to_dto, to_path_dto, to_segment_dto,
};

map_values!(kind_to_dto: JobKind => JobKindDto { Plan, PluginTask, Upload, Download });

map_values!(status_to_dto: JobStatus => JobStatusDto {
    Draft, Queued, Running, WaitingInput, Cancelling, Succeeded, Failed, Cancelled, Interrupted,
});

map_values!(column_kind_to_dto: ColumnType => ReportColumnKind { Text, Number, Date, Badge });

map_values!(pub(crate) draft_mode_from_dto: CreateDraftRequestKind => ClipboardMode { Copy, Cut });

pub(crate) fn view_to_job_dto(view: &JobView) -> JobDto {
    to_job_dto(&view.job, view.question.as_ref(), view.held_for_restart)
}

/// A job as clients see it, with live progress and its pending question (HTTP and WebSocket).
pub(crate) fn to_job_dto(
    job: &Job,
    question: Option<&JobQuestion>,
    held_for_restart: bool,
) -> JobDto {
    let reason = job.not_resumable.as_deref();
    JobDto {
        id: job.id.to_string(),
        kind: kind_to_dto(job.kind),
        status: status_to_dto(job.status),
        label: label_to_dto(&job.label),
        plan: job.plan.as_deref().map(|plan| plan_to_dto(plan, None)),
        draft: job.draft.as_deref().map(draft_to_dto),
        task: job.task.as_deref().map(task_to_dto),
        progress: progress_to_dto(&job.progress),
        result: job.result.as_ref().map(result_to_dto),
        error: job.error.as_ref().map(error_to_dto),
        question: question.map(question_to_dto),
        hold_reason: held_for_restart,
        created_at: timestamp(job.created_at),
        started_at: job.started_at.map(timestamp),
        finished_at: job.finished_at.map(timestamp),
        attempt: job.attempt,
        not_resumable: reason.map(|reason| JobNotResumable {
            reason: reason.into(),
        }),
        retried_as: job.retried_as.as_ref().map(ToString::to_string),
    }
}

/// Which task a job runs. Its input stays here.
fn task_to_dto(task: &JobTask) -> JobTaskDto {
    JobTaskDto {
        plugin_id: task.plugin_id.as_str().into(),
        task_name: task.task_name.as_str().into(),
        plugin_version: task.plugin_version.as_str().into(),
        quiet: task.is_quiet,
    }
}

/// What a job waiting for Start holds; a template's operation inputs (`input`) stay here.
fn draft_to_dto(draft: &JobDraft) -> JobDraftDto {
    match draft {
        JobDraft::Transfer(draft) => JobDraftDto::Transfer(JobDraftTransfer {
            mode: clipboard_mode_to_dto(draft.mode),
            sources: draft.sources.iter().map(to_path_dto).collect(),
        }),
        JobDraft::PlanTemplate(draft) => JobDraftDto::PlanTemplate(JobDraftPlanTemplate {
            plugin_id: draft.plugin_id.as_str().into(),
            plugin_version: draft.plugin_version.as_str().into(),
            operations: draft.operations.iter().map(operation_to_dto).collect(),
            conflict_policy: conflict_policy_to_dto(draft.conflict_policy),
        }),
    }
}

fn operation_to_dto(operation: &TemplateOperation) -> JobDraftPlanTemplateOperationsItem {
    let outputs = operation.declared_outputs.iter();
    JobDraftPlanTemplateOperationsItem {
        operation_id: operation.operation_id.as_str().into(),
        inputs: operation.inputs.iter().map(to_path_dto).collect(),
        declared_outputs: outputs
            .map(|names| names.iter().map(to_segment_dto).collect())
            .collect(),
    }
}

pub(crate) fn report_to_dto(report: ReportTable) -> JobReportDto {
    let cell_to_dto = |cell| match cell {
        ReportCell::Text(text) => Some(ReportCellValue::Text(text)),
        ReportCell::Number(number) => Some(ReportCellValue::Number(number)),
        ReportCell::Boolean(value) => Some(ReportCellValue::Bool(value)),
        ReportCell::Null => None,
    };
    let columns = report.columns.into_iter().map(|column| ReportColumn {
        id: column.id,
        title: column.title,
        kind: column_kind_to_dto(column.kind),
    });
    let rows = report.rows.into_iter().map(|row| {
        row.into_iter()
            .map(|(id, cell)| (id, cell_to_dto(cell)))
            .collect()
    });
    JobReportDto {
        title: report.title,
        columns: columns.collect(),
        rows: rows.collect(),
    }
}

#[cfg(test)]
mod tests {
    use fdash_application::JobView;
    use fdash_contracts::{Contract as _, JobDto, Wire as _};
    use fdash_domain::{
        EntryName, Job, JobId, JobLabel, JobLabelItems, JobTask, NewJob, UserId, VfsPath,
        create_plugin_task_job,
    };
    use fdash_json::Json;

    use super::view_to_job_dto;

    fn job() -> Job {
        let new = NewJob {
            id: JobId::parse("job-1").unwrap(),
            owner_id: UserId::owner(),
            now: 1,
        };
        let task = JobTask {
            plugin_id: "checksums".to_owned(),
            task_name: "verify".to_owned(),
            input: Json::parse(r#"{"secret":"x"}"#).unwrap(),
            plugin_version: "2.0.0".to_owned(),
            is_quiet: false,
            device: None,
        };
        let label = JobLabel::Plugin {
            plugin_id: "checksums".to_owned(),
            command_id: None,
            title: "Checksums".into(),
            items: None,
        };
        create_plugin_task_job(new, task, label)
    }

    /// The job on the wire, which its contract accepts.
    fn wire(view: &JobView) -> Json {
        let dto = view_to_job_dto(view);
        let json = dto.to_json();
        assert_eq!(JobDto::parse(json.clone()), Ok(dto));
        json
    }

    fn part(json: &Json, key: &str) -> Option<String> {
        let object = json.as_object().unwrap();
        object.get(key).map(Json::to_text)
    }

    #[test]
    fn shows_which_plugin_task_a_job_runs_without_its_input() {
        let shown = part(&wire(&job().into()), "task");
        let expected = r#"{"pluginId":"checksums","taskName":"verify","pluginVersion":"2.0.0"}"#;
        assert_eq!(shown.as_deref(), Some(expected));
    }

    #[test]
    fn marks_a_queued_job_held_for_a_restart() {
        let mut view = JobView::from(job());
        assert_eq!(part(&wire(&view), "holdReason"), None);
        view.held_for_restart = true;
        let held = part(&wire(&view), "holdReason");
        assert_eq!(held.as_deref(), Some(r#""restart""#));
    }

    #[test]
    fn sends_the_label_as_data_never_as_a_sentence() {
        let mut job = job();
        job.label = JobLabel::Copy {
            items: JobLabelItems {
                names: vec![EntryName::from_bytes(b"b\xff").unwrap()],
                count: 1,
            },
            target: Some(VfsPath::parse_text("/work/dst").unwrap()),
        };
        let expected = concat!(
            r#"{"kind":"copy","items":{"names":[{"bytes":"Yv8="}],"count":1},"#,
            r#""target":{"rootId":"work","segments":["dst"]}}"#
        );
        let label = part(&wire(&job.into()), "label");
        assert_eq!(label.as_deref(), Some(expected));
    }
}
