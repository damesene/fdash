//! Reads the rows of `job_steps`.

use fdash_domain::{
    DomainErrorCode, EntryKind, FolderChange, ItemMark, JobFolder, JobStep, JobStepStatus, Proof,
    RecordedOutcome, RecordedStep, RootId, StepEnding, StepIntent, StepRef, VfsPath,
};
use fdash_json::MAX_SAFE_INTEGER;
use rusqlite::Row;

use super::job_row::{named, natural};
use super::step_intent_codec::{intent_from_column, made_from_column};

/// What a resume reads of a step. A done one with a source tells only that it is done (domain `ended_outcome`).
pub(super) const RECORDED_COLUMNS: &str = "ref, status, target,
     CASE WHEN status = 'done' AND source IS NOT NULL THEN NULL ELSE intent_json END AS intent_json";

/// A step as a resume reads it, of [`RECORDED_COLUMNS`]. A begun step that cannot be read is given an intent that matches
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

fn step_from_row(row: &Row<'_>) -> rusqlite::Result<JobStep> {
    let error_code: Option<String> = row.get("error_code")?;
    let ending: Option<String> = row.get("ending")?;
    let made: Option<String> = row.get("made_json")?;
    Ok(JobStep {
        seq: natural(row, "seq")?,
        operation_index: usize::try_from(natural(row, "operation_index")?).unwrap_or(usize::MAX),
        step_ref: StepRef::from_recorded(row.get("ref")?),
        source: path(row, "source")?,
        target: path(row, "target")?,
        status: named(row, "status", JobStepStatus::from_text)?,
        bytes: natural(row, "bytes")?,
        error_code: error_code.and_then(|code| DomainErrorCode::from_text(&code)),
        ending: ending.and_then(|ending| StepEnding::from_text(&ending)),
        made: made.and_then(|made| made_from_column(&made)),
    })
}

/// An ended step with what it was about to do, where that is kept.
pub(super) fn ended_step_from_row(
    row: &Row<'_>,
) -> rusqlite::Result<(JobStep, Option<StepIntent>)> {
    let intent: Option<String> = row.get("intent_json")?;
    let intent = intent.and_then(|intent| intent_from_column(&intent));
    Ok((step_from_row(row)?, intent))
}

/// `None` when the row cannot be read: then nothing is known of the folder.
pub(super) fn folder_from_row(row: &Row<'_>) -> rusqlite::Result<Option<JobFolder>> {
    let made: Option<String> = row.get("made_json")?;
    let change = match made.map(|made| made_from_column(&made)) {
        None => Some(FolderChange::Removed),
        Some(made) => made.map(FolderChange::Made),
    };
    let index = usize::try_from(natural(row, "operation_index")?).unwrap_or(usize::MAX);
    Ok(path(row, "path")?
        .zip(change)
        .map(|(path, change)| JobFolder {
            operation_index: index,
            path,
            change,
        }))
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
        replaced: false,
        lookalike: false,
        emptied: false,
        copied: false,
        proof: Proof::Strong,
        edit: None,
    }
}
