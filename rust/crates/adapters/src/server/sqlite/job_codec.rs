//! The JSON columns of the `jobs` table (brief 10.3, ADR-0018) but for the plan and the report. Each is a
//! versioned format of its own; their shapes belong to this adapter, not to the wire.

use fdash_contracts::{Contract, JobProgressDto, Schema, VFS_PATH_SCHEMA};
use fdash_core_api::wire::{progress_from_dto, progress_to_dto};
use fdash_domain::{
    DeviceKind, DomainError, DomainErrorCode, JobPhase, JobProgress, JobReport, JobResult, JobTask,
    PlanId,
};
use fdash_json::{Json, JsonObject, WireText};

use crate::server::storage::stored::{
    StoredName, TEXT, WHOLE, from_zero, list, object, optional, required, with_field,
};
use crate::server::storage::versioned_format::{Migration, VersionedFormat};

stored_names!(JobPhase);

/// `z.number().nonnegative()`.
pub(super) static SIZE: Schema = Schema::Number {
    whole: false,
    checks: &[from_zero(true)],
};

static PROGRESS: Schema = object(&[
    required("phase", JobPhase::SCHEMA),
    required("bytesDone", &SIZE),
    optional("bytesTotal", &SIZE),
    required("itemsDone", &WHOLE),
    optional("itemsTotal", &WHOLE),
    optional("currentItem", &VFS_PATH_SCHEMA),
]);

static PROGRESS_FORMAT: VersionedFormat = VersionedFormat {
    name: "job-progress",
    schema: &PROGRESS,
    current_version: 1,
    migrations: &[],
};

pub(super) fn progress_to_column(progress: &JobProgress) -> String {
    // `waiting` is live only (R-B1): a stored job is never waiting for this run's cleanup.
    PROGRESS_FORMAT.encode_text(&JobProgressDto {
        waiting: false,
        ..progress_to_dto(progress)
    })
}

/// The stored progress. It only describes the job, so an unreadable one is as at the start, and an
/// unreadable item is left out.
pub(super) fn progress_from_column(text: &str) -> JobProgress {
    let stored = PROGRESS_FORMAT.decode_text::<JobProgressDto>(text);
    let read = stored.ok().and_then(|stored| {
        let without_item = JobProgressDto {
            current_item: None,
            ..stored.clone()
        };
        let read = progress_from_dto(&stored);
        read.or_else(|_| progress_from_dto(&without_item)).ok()
    });
    read.unwrap_or(JobProgress::INITIAL)
}

stored_object! {
    struct StoredError {
        required code "code": String = &TEXT,
        required message "message": WireText = &TEXT,
        optional details "details": JsonObject = &Schema::Record {
            key: &TEXT,
            value: &Schema::Json,
        },
    }
}

static ERROR_FORMAT: VersionedFormat = VersionedFormat {
    name: "job-error",
    schema: StoredError::SCHEMA,
    current_version: 1,
    migrations: &[],
};

pub(super) fn error_to_column(error: &DomainError) -> String {
    ERROR_FORMAT.encode_text(&StoredError {
        code: error.code.as_str().to_owned(),
        message: error.message.as_str().into(),
        details: error.details.clone(),
    })
}

pub(super) fn error_from_column(text: &str) -> DomainError {
    match ERROR_FORMAT.decode_text::<StoredError>(text) {
        Ok(stored) => DomainError {
            code: DomainErrorCode::from_text(&stored.code).unwrap_or(DomainErrorCode::IoError),
            message: stored.message.to_string_lossy().into_owned(),
            details: stored.details,
        },
        Err(_) => DomainError::new(
            DomainErrorCode::IoError,
            "The stored error of this job is unreadable",
        ),
    }
}

stored_object! {
    struct StoredTask {
        required plugin_id "pluginId": String = &TEXT,
        required task_name "taskName": String = &TEXT,
        required input "input": Json = &Schema::Json,
        // Version 2 (OQ-5); empty for tasks stored before, so they restart with the installed version.
        required plugin_version "pluginVersion": String = &TEXT,
        // Added within version 2: absent is no.
        optional quiet "quiet": bool = &Schema::Bool,
        // As quiet; one this fdash does not know has the settings of Everywhere.
        optional device "device": String = &TEXT,
    }
}

static TASK_FORMAT: VersionedFormat = VersionedFormat {
    name: "job-task",
    schema: StoredTask::SCHEMA,
    current_version: 2,
    migrations: &[Migration {
        // The plugin version a task was started with is unknown for older tasks.
        from: 1,
        migrate: |document| with_field(document, "pluginVersion", "".into()),
    }],
};

pub(super) fn task_to_column(task: &JobTask) -> String {
    TASK_FORMAT.encode_text(&StoredTask {
        plugin_id: task.plugin_id.clone(),
        task_name: task.task_name.clone(),
        input: task.input.clone(),
        plugin_version: task.plugin_version.clone(),
        quiet: task.is_quiet.then_some(true),
        device: task.device.map(|device| device.as_str().to_owned()),
    })
}

pub(super) fn task_from_column(text: &str) -> Result<JobTask, String> {
    let stored: StoredTask = TASK_FORMAT.decode_text(text)?;
    Ok(JobTask {
        plugin_id: stored.plugin_id,
        task_name: stored.task_name,
        input: stored.input,
        plugin_version: stored.plugin_version,
        is_quiet: stored.quiet.unwrap_or(false),
        device: stored.device.as_deref().and_then(DeviceKind::from_text),
    })
}

stored_object! {
    /// The summary of a plugin task's report (the rows are in `job_reports`).
    struct StoredReportSummary {
        optional title "title": WireText = &TEXT,
        required rows "rows": u64 = &WHOLE,
    }
}

stored_object! {
    struct StoredResult {
        optional plan_id "planId": String = &TEXT,
        optional items_skipped "itemsSkipped": u64 = &WHOLE,
        optional warnings "warnings": Vec<WireText> = &list(&TEXT),
        // Version 2.
        optional report "report": StoredReportSummary = StoredReportSummary::SCHEMA,
    }
}

static RESULT_FORMAT: VersionedFormat = VersionedFormat {
    name: "job-result",
    schema: StoredResult::SCHEMA,
    current_version: 2,
    migrations: &[Migration {
        // `report` is new and optional; older results have none.
        from: 1,
        migrate: |document| document,
    }],
};

pub(super) fn result_to_column(result: &JobResult) -> String {
    let report = result.report.as_ref();
    RESULT_FORMAT.encode_text(&StoredResult {
        plan_id: result.plan_id.as_ref().map(ToString::to_string),
        items_skipped: result.items_skipped,
        warnings: result.warnings.clone(),
        report: report.map(|report| StoredReportSummary {
            title: report.title.clone(),
            rows: report.rows,
        }),
    })
}

/// The stored result; it only describes the job, so an unreadable one is left out.
pub(super) fn result_from_column(text: &str) -> Option<JobResult> {
    let stored: StoredResult = RESULT_FORMAT.decode_text(text).ok()?;
    Some(JobResult {
        plan_id: stored.plan_id.and_then(|id| PlanId::parse(&id).ok()),
        report: stored.report.map(|report| JobReport {
            title: report.title,
            rows: report.rows,
        }),
        items_skipped: stored.items_skipped,
        warnings: stored.warnings,
    })
}

#[cfg(test)]
mod tests {
    use fdash_domain::{JobPhase, JobProgress};

    use super::{progress_from_column, result_from_column, task_from_column};

    #[test]
    fn a_task_and_a_result_stored_before_version_2_are_read() {
        let task = r#"{"schemaVersion":1,"pluginId":"p","taskName":"t","input":{"a":1}}"#;
        let task = task_from_column(task).unwrap();
        assert_eq!((&*task.plugin_id, &*task.task_name), ("p", "t"));
        assert_eq!(task.input.to_text(), r#"{"a":1}"#);
        assert_eq!(task.plugin_version, "");
        let result = r#"{"schemaVersion":1,"planId":"plan-1","itemsSkipped":2}"#;
        let result = result_from_column(result).unwrap();
        assert_eq!(result.plan_id.unwrap().as_str(), "plan-1");
        assert_eq!((result.items_skipped, result.report), (Some(2), None));
    }

    #[test]
    fn an_item_that_cannot_be_read_is_left_out_of_the_progress() {
        let text = concat!(
            r#"{"schemaVersion":1,"phase":"working","bytesDone":5,"itemsDone":1,"#,
            r#""currentItem":{"rootId":"media","segments":[{"bytes":"YQ=="}]}}"#
        );
        let progress = progress_from_column(text);
        assert_eq!(
            (progress.phase, progress.bytes_done),
            (JobPhase::Working, 5)
        );
        assert_eq!(progress.current_item, None);
        assert_eq!(progress_from_column("{}"), JobProgress::INITIAL);
    }
}
