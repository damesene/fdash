//! Counterpart of `packages/job-runtime/src/executor/resumed-step.ts`.

use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, FolderAtSource, StepIntent, StepRef, VfsPath,
};

use super::conflict_resolver::Taking;
use super::earlier_attempts::Begun;
use super::execution_state::ExecutionState;

/// What is left of a step an earlier attempt began and did not report.
#[derive(Debug, Clone)]
pub(super) enum Remaining {
    /// The item is at the target, nothing is left.
    Done,
    /// Nothing is to be made of what has the source's name now, also when nothing shows that the step
    /// had begun: it is not part of the step (a log file began anew) or cannot be told from an item that
    /// is not.
    Other,
    /// The source is still there and this item at the target has its kind, size and time, or its copy was
    /// recorded as made. A file the user put there meanwhile can be the same: only equal contents make it
    /// the copy.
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
    step_ref: &StepRef,
    Begun { target, intent }: Begun<'_>,
    source: &Result<Entry, DomainError>,
    taking: Taking,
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
    // Not every target keeps the time of a file, so a copy that was made may not look like one.
    let is_unchanged = intent.source.is_unchanged(source);
    if is_unchanged && intent.copied && intent.may_have_gone(&found) {
        return Ok(Remaining::Compare(found));
    }
    // The target exists. Whatever it holds, it may be all that is left of the recorded item: that one
    // may have gone there, and the user may have changed it since.
    if !has_landed && !is_recorded(intent, source, &found) {
        return Ok(Remaining::Other);
    }
    if source.kind == EntryKind::Directory {
        // One item: still the folder itself, before a rename to another case of its name.
        if found.kind != EntryKind::Directory || state.is_one_item(source, &found)? {
            return Ok(Remaining::Again);
        }
        if !may_be_renamed(state, step_ref, source, target, taking) {
            return Ok(Remaining::Into(target.clone()));
        }
        // Nothing of another folder goes into the renamed one, where it could replace what was taken.
        return Ok(match intent.folder_at_source(source, &found) {
            FolderAtSource::Recorded => Remaining::Into(target.clone()),
            FolderAtSource::Other => Remaining::Done,
            FolderAtSource::Unsure => Remaining::Other,
        });
    }
    if !has_landed {
        return Ok(Remaining::Again);
    }
    if is_unchanged {
        return Ok(Remaining::Compare(found));
    }
    // The item itself, changed since it was copied: the copy is outdated. Else the target may be all
    // that is left of the recorded item.
    if intent.source.is_marked_item(source) && !intent.may_have_gone(&found) {
        return Ok(Remaining::Again);
    }
    Ok(Remaining::Other)
}

/// Whether the folder `target` may be the one recorded, renamed as a whole. Steps recorded below it show that
/// its contents went one by one, where a filesystem refuses to rename a folder. It may number a folder
/// anew then and change its creation time (a layered one does when the first item leaves).
fn may_be_renamed(
    state: &ExecutionState<'_>,
    step_ref: &StepRef,
    source: &Entry,
    target: &VfsPath,
    taking: Taking,
) -> bool {
    taking != Taking::Copy
        && state.input.roots.same_device(&source.path, target)
        && !state.has_steps_below(step_ref)
}

/// Whether `source` is the item the step was about to take, changed or not, as far as that can be told.
/// `target` holds something else than its copy, which may still be all that is left of it, edited since.
fn is_recorded(intent: &StepIntent, source: &Entry, target: &Entry) -> bool {
    let mark = &intent.source;
    let is_unchanged = mark.is_unchanged(source);
    if intent.may_have_gone(target) && !is_unchanged {
        return false;
    }
    if mark.is_marked_item(source) {
        return true;
    }
    // A folder changes with its contents, which are decided one by one.
    if source.kind == EntryKind::Directory {
        return mark.kind == EntryKind::Directory;
    }
    is_unchanged && !mark.may_be_other_item(source)
}
