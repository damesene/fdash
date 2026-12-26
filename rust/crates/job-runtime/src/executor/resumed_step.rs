//! What is left of a step that an earlier attempt began and did not report.

use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, FolderAtSource, StepEnding, StepIntent,
    StepRef, VfsPath,
};

use super::conflict_resolver::Taking;
use super::earlier_attempts::Begun;
use super::execution_state::ExecutionState;

/// What is left of a step an earlier attempt began and did not report.
#[derive(Debug, Clone)]
pub(super) enum Remaining {
    /// The item is at the target, nothing is left. How it came there, where that is certain.
    Done(Option<StepEnding>),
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

impl Remaining {
    pub(super) fn ending(&self) -> Option<StepEnding> {
        match self {
            Self::Done(ending) => *ending,
            _ => None,
        }
    }
}

/// How the item of a step that has landed came to the target, where `found` is now. A file that only looks like
/// the source may have been renamed all the same (a rename on FAT changes the file number).
fn ending_of(intent: &StepIntent, found: &Entry) -> Option<StepEnding> {
    if intent.emptied {
        Some(StepEnding::Walked)
    } else if intent.was_renamed(found, None) {
        Some(StepEnding::Renamed)
    } else {
        intent.copied.then_some(StepEnding::Copied)
    }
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
        Err(_) if has_landed => {
            let ending = found.and_then(|found| ending_of(intent, &found));
            return Ok(Remaining::Done(ending));
        }
        Err(error) => return Err(error.clone()),
    };
    let Some(found) = found else {
        return Ok(Remaining::Again);
    };
    // The source's name holds another item by now, which a later step may have put there.
    if intent.was_renamed(&found, Some(source)) {
        return Ok(Remaining::Done(Some(StepEnding::Renamed)));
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
        return Ok(if taking == Taking::Copy {
            Remaining::Into(target.clone())
        } else {
            remaining_of_folder(state, step_ref, intent, source, &found)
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

/// What is left of a move of the folder `source` when another folder is at the target:
///
/// | At the target               | At the source                    | Left                          |
/// | --------------------------- | -------------------------------- | ----------------------------- |
/// | the recorded creation time  | certainly another one            | nothing, the new folder stays |
/// | another creation time       | the recorded folder              | its contents                  |
/// | anything else               |                                  | nothing, both stay            |
///
/// The last row does not hold when steps below the folder are recorded: its contents went one by one, where
/// a filesystem refuses to rename it. That may change its number and creation time (a layered one).
fn remaining_of_folder(
    state: &ExecutionState<'_>,
    step_ref: &StepRef,
    intent: &StepIntent,
    source: &Entry,
    found: &Entry,
) -> Remaining {
    match intent.folder_at_source(source, found) {
        FolderAtSource::Other => Remaining::Done(Some(StepEnding::Renamed)),
        FolderAtSource::Unsure if !state.has_steps_below(step_ref) => Remaining::Other,
        FolderAtSource::Recorded | FolderAtSource::Unsure => Remaining::Into(found.path.clone()),
    }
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
