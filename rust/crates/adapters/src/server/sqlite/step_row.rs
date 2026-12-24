//! Counterpart of the `job_steps` rows in `packages/adapters-node/src/persistence/sqlite/job-row.ts`.

use fdash_domain::{
    DomainErrorCode, EntryKind, ItemMark, JobStep, JobStepStatus, Proof, RecordedOutcome,
    RecordedStep, RootId, StepIntent, StepRef, VfsPath,
};
use fdash_json::MAX_SAFE_INTEGER;
use rusqlite::Row;

use super::job_row::{named, natural};
use super::step_intent_codec::intent_from_column;

/// A step as a resume reads it. A begun step that cannot be read is given an intent that matches
/// nothing, so the step is done again and its end is never guessed.
pub(super) fn recorded_step_from_row(row: &Row<'_>) -> rusqlite::Result<RecordedStep> {
    let step_ref = StepRef::from_recorded(row.get("ref")?);
    let status: String = row.get("status")?;
    let outcome = match status.as_str() {
        "done" => {
            let intent: Option<String> = row.get("intent_json")?;
            RecordedOutcome::Done {
                target: path(row, "target")?,
                intent: intent.and_then(|intent| intent_from_column(&intent)),
            }
        }
        "skipped" => RecordedOutcome::Skipped,
        // Begun, or failed with its intent kept: what it did has to be looked up.
        _ => {
            let target = path(row, "target")?.map_or_else(unreadable_target, Ok)?;
            let intent: Option<String> = row.get("intent_json")?;
            let intent = intent.and_then(|intent| intent_from_column(&intent));
            RecordedOutcome::Started {
                target,
                intent: intent.unwrap_or_else(unreadable_intent),
            }
        }
    };
    Ok(RecordedStep { step_ref, outcome })
}

pub(super) fn step_from_row(row: &Row<'_>) -> rusqlite::Result<JobStep> {
    let error_code: Option<String> = row.get("error_code")?;
    Ok(JobStep {
        seq: natural(row, "seq")?,
        operation_index: usize::try_from(natural(row, "operation_index")?).unwrap_or(usize::MAX),
        step_ref: StepRef::from_recorded(row.get("ref")?),
        source: path(row, "source")?,
        target: path(row, "target")?,
        status: named(row, "status", JobStepStatus::from_text)?,
        bytes: natural(row, "bytes")?,
        error_code: error_code.and_then(|code| DomainErrorCode::from_text(&code)),
    })
}

fn path(row: &Row<'_>, column: &str) -> rusqlite::Result<Option<VfsPath>> {
    let text: Option<String> = row.get(column)?;
    Ok(text.and_then(|text| VfsPath::parse_text(&text).ok()))
}

/// Stands for a stored target that cannot be read: no item is there.
fn unreadable_target() -> rusqlite::Result<VfsPath> {
    let root = RootId::parse("unreadable")
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    Ok(VfsPath::root(root))
}

/// Stands for a stored intent that cannot be read: nothing looks like it.
fn unreadable_intent() -> StepIntent {
    StepIntent {
        source: ItemMark {
            kind: EntryKind::Other,
            size: None,
            mtime_ms: -MAX_SAFE_INTEGER,
            identity: None,
            born: None,
            born_uncertain: false,
        },
        lookalike: false,
        emptied: false,
        copied: false,
        proof: Proof::Strong,
    }
}
