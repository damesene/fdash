//! Jobs from the JSON of the vectors.

use std::sync::Arc;

use fdash_domain::{
    ClipboardMode, DomainError, DomainErrorCode, Job, JobDraft, JobId, JobKind, JobLabel,
    JobLabelItems, JobPhase, JobProgress, JobReport, JobResult, JobStatus, JobTask, NewJob,
    PlanChoices, PlanTemplateDraft, TemplateOperation, TransferDraft, UserId,
};
use fdash_json::Json;

use crate::files::text;
use crate::read::{
    count, field, index, integer, list, name, names, option, path, paths, plan, plan_id, policy,
    text_of, value, wire_text,
};

pub(crate) fn job_id(id: &str) -> JobId {
    JobId::parse(id).expect("a valid id")
}

/// What the vectors give every new job.
pub(crate) fn new_job() -> NewJob {
    NewJob {
        id: job_id("job-1"),
        owner_id: UserId::owner(),
        now: 1_000,
    }
}

pub(crate) fn mode(json: &Json) -> ClipboardMode {
    value(ClipboardMode::from_text, json)
}

pub(crate) fn error(json: &Json) -> DomainError {
    DomainError {
        code: value(DomainErrorCode::from_text, field(json, "code")),
        message: text_of(json, "message"),
        details: option(json, "details").and_then(Json::as_object).cloned(),
    }
}

fn label_items(json: &Json) -> JobLabelItems {
    JobLabelItems {
        names: names(field(json, "names")),
        count: index(field(json, "count")),
    }
}

pub(crate) fn label(json: &Json) -> JobLabel {
    let items = || label_items(field(json, "items"));
    let target = || path(field(json, "target"));
    let optional_target = || option(json, "target").map(path);
    match text_of(json, "kind").as_str() {
        "copy" => JobLabel::Copy {
            items: items(),
            target: optional_target(),
        },
        "move" => JobLabel::Move {
            items: items(),
            target: optional_target(),
        },
        "delete" => JobLabel::Delete { items: items() },
        "rename" => JobLabel::Rename {
            items: items(),
            new_name: name(field(json, "newName")),
        },
        "newFolder" => JobLabel::NewFolder {
            items: items(),
            target: target(),
        },
        "upload" => JobLabel::Upload {
            items: items(),
            target: target(),
        },
        "download" => JobLabel::Download {
            items: items(),
            file_name: name(field(json, "fileName")),
        },
        "text" => JobLabel::Text {
            text: wire_text(field(json, "text")),
        },
        "plugin" => JobLabel::Plugin {
            plugin_id: text_of(json, "pluginId"),
            command_id: option(json, "commandId").map(text),
            title: wire_text(field(json, "title")),
            items: option(json, "items").map(label_items),
        },
        other => panic!("unknown label {other}"),
    }
}

fn progress(json: &Json) -> JobProgress {
    JobProgress {
        phase: value(JobPhase::from_text, field(json, "phase")),
        waiting: option(json, "waiting").is_some(),
        bytes_done: count(field(json, "bytesDone")),
        bytes_total: option(json, "bytesTotal").map(count),
        items_done: count(field(json, "itemsDone")),
        items_total: option(json, "itemsTotal").map(count),
        current_item: option(json, "currentItem").map(path),
    }
}

pub(crate) fn template(json: &Json) -> PlanTemplateDraft {
    PlanTemplateDraft {
        title: wire_text(field(json, "title")),
        plugin_id: text_of(json, "pluginId"),
        plugin_version: text_of(json, "pluginVersion"),
        operations: list(field(json, "operations"), |operation| TemplateOperation {
            operation_id: text_of(operation, "operationId"),
            input: field(operation, "input").clone(),
            inputs: paths(field(operation, "inputs")),
            declared_outputs: list(field(operation, "declaredOutputs"), names),
        }),
        conflict_policy: policy(json),
    }
}

fn draft(json: &Json) -> JobDraft {
    if text_of(json, "kind") == "planTemplate" {
        return JobDraft::PlanTemplate(template(json));
    }
    JobDraft::Transfer(TransferDraft {
        mode: mode(field(json, "mode")),
        sources: paths(field(json, "sources")),
    })
}

pub(crate) fn task(json: &Json) -> JobTask {
    JobTask {
        plugin_id: text_of(json, "pluginId"),
        task_name: text_of(json, "taskName"),
        input: field(json, "input").clone(),
        plugin_version: text_of(json, "pluginVersion"),
        is_quiet: false,
        device: None,
    }
}

fn result(json: &Json) -> JobResult {
    JobResult {
        plan_id: option(json, "planId").map(|id| plan_id(&text(id))),
        report: option(json, "report").map(|report| JobReport {
            title: option(report, "title").map(wire_text),
            rows: count(field(report, "rows")),
        }),
        items_skipped: option(json, "itemsSkipped").map(count),
        warnings: option(json, "warnings").map(|warnings| list(warnings, wire_text)),
    }
}

pub(crate) fn job(json: &Json) -> Job {
    Job {
        id: job_id(&text_of(json, "id")),
        kind: value(JobKind::from_text, field(json, "kind")),
        status: value(JobStatus::from_text, field(json, "status")),
        owner_id: UserId::parse(&text_of(json, "ownerId")).expect("a valid id"),
        label: label(field(json, "label")),
        plan: option(json, "plan").map(plan).map(Arc::new),
        choices: PlanChoices::default(),
        disks: Vec::new(),
        draft: option(json, "draft").map(draft).map(Arc::new),
        task: option(json, "task").map(task).map(Arc::new),
        progress: progress(field(json, "progress")),
        result: option(json, "result").map(result),
        error: option(json, "error").map(error),
        created_at: integer(field(json, "createdAt")),
        started_at: option(json, "startedAt").map(integer),
        finished_at: option(json, "finishedAt").map(integer),
        attempt: count(field(json, "attempt")),
        not_resumable: option(json, "notResumable").map(|reason| text_of(reason, "reason")),
        retried_as: option(json, "retriedAs").map(|id| job_id(&text(id))),
        undoes: None,
        keeps_marks: true,
    }
}
