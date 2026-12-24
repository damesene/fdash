//! Counterpart of `packages/job-runtime/src/executor/resumed-step.ts`.

use fdash_domain::{DomainError, DomainErrorCode, Entry, EntryKind, StepIntent, VfsPath};

use super::execution_state::ExecutionState;

/// What is left of a step an earlier attempt began and did not report.
#[derive(Debug, Clone)]
pub(super) enum Remaining {
    /// The item is at the target, nothing is left.
    Done,
    /// The source is still there and this item at the target has its kind, size and time. So has a
    /// file the user put there meanwhile: only equal contents make it the copy.
    Compare(Entry),
    /// A folder whose target exists; its contents go there.
    Into(VfsPath),
    /// Nothing proves that the step happened, so it is decided and done afresh.
    Again,
}

/// Compares what the attempt recorded before the step (`StepIntent`) with what is there now. A
/// source that is gone while the target does not prove the step is a lost file: its lookup error is
/// the answer, never a success (brief 7.4).
pub(super) fn remaining_of(
    state: &ExecutionState<'_>,
    target: &VfsPath,
    intent: &StepIntent,
    source: &Result<Entry, DomainError>,
) -> Result<Remaining, DomainError> {
    let is_missing = |error: &DomainError| error.code == DomainErrorCode::NotFound;
    if let Err(error) = source
        && !is_missing(error)
    {
        return Err(error.clone());
    }
    let found = match state.stat(target) {
        Err(error) if is_missing(&error) => None,
        found => Some(found?),
    };
    let has_landed = intent.has_landed(found.as_ref(), source.as_ref().ok());
    let source = match source {
        Ok(source) => source,
        Err(_) if has_landed => return Ok(Remaining::Done),
        Err(error) => return Err(error.clone()),
    };
    let Some(found) = found else {
        return Ok(Remaining::Again);
    };
    // The source's name holds another item by now, which a later step may have put there.
    if intent.was_renamed(&found, Some(source)) {
        return Ok(Remaining::Done);
    }
    if source.kind == EntryKind::Directory {
        // One item: still the folder itself, before a rename to another case of its name.
        if found.kind != EntryKind::Directory || state.is_one_item(source, &found)? {
            return Ok(Remaining::Again);
        }
        return Ok(Remaining::Into(target.clone()));
    }
    // A source that changed since it was copied has an outdated copy.
    if !has_landed || !intent.source.is_unchanged(source) {
        return Ok(Remaining::Again);
    }
    Ok(Remaining::Compare(found))
}
