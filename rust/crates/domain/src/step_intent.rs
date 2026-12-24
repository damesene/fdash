//! Counterpart of `packages/domain/src/step-intent.ts`.

use crate::entry::{Entry, EntryKind};
use crate::job_step::{JobStep, JobStepStatus, StepRef};
use crate::vfs_path::VfsPath;

/// What an item looked like at one moment, enough to recognise it later at another path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemMark {
    pub kind: EntryKind,
    pub size: Option<u64>,
    pub mtime_ms: i64,
    /// `Entry::identity`: a renamed item keeps it, a copy never has it, a later item may get it.
    pub identity: Option<String>,
    /// `Entry::born`, where it is known.
    pub born: Option<String>,
}

/// What a job recorded durably before it began a step, so a resumed job can tell a step it did from
/// one it did not (brief 7.4). Without it, a source that is gone and a target that exists would only
/// be a guess.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepIntent {
    /// The item the step takes to its target.
    pub source: ItemMark,
    /// The target held an item of the source's kind, size and time before the step, so finding one
    /// there later proves nothing.
    pub lookalike: bool,
    /// Everything of a moved folder is at the target and recorded; only its emptied source was left
    /// to remove.
    pub emptied: bool,
    /// The copy of a moved file is at the target and on disk, only the source was left to remove:
    /// what looks like the source there is the copy, also when the target held a `lookalike` before.
    pub copied: bool,
}

/// A step about to begin: recorded before anything changes, replaced when the step ends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IntendedStep {
    pub operation_index: usize,
    pub step_ref: StepRef,
    pub source: VfsPath,
    /// Where the item goes, after names and conflicts were decided.
    pub target: VfsPath,
    pub intent: StepIntent,
}

/// What earlier attempts of a job recorded about one step.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RecordedOutcome {
    Done {
        /// Where its result went (a delete has none).
        target: Option<VfsPath>,
        /// Only when the step had no source item its result could be compared with (an output of a
        /// plugin, a written file).
        intent: Option<StepIntent>,
    },
    Skipped,
    Started {
        target: VfsPath,
        intent: StepIntent,
    },
}

impl RecordedOutcome {
    /// Done, with nothing known of its result.
    pub const DONE: Self = Self::Done {
        target: None,
        intent: None,
    };

    pub fn is_done(&self) -> bool {
        matches!(self, Self::Done { .. })
    }
}

/// What stays recorded of a step that ended, `begun` as it was recorded before; `None` when nothing
/// does. A failed step counts as begun, because it may have changed something.
pub fn ended_outcome(step: &JobStep, begun: Option<&StepIntent>) -> Option<RecordedOutcome> {
    let target = step.target.clone();
    match step.status {
        JobStepStatus::Skipped => Some(RecordedOutcome::Skipped),
        JobStepStatus::Failed => Some(RecordedOutcome::Started {
            target: target?,
            intent: begun?.clone(),
        }),
        JobStepStatus::Done => Some(RecordedOutcome::Done {
            target,
            intent: begun.filter(|_| step.source.is_none()).cloned(),
        }),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedStep {
    pub step_ref: StepRef,
    pub outcome: RecordedOutcome,
}

/// Modification times are equal within this: FAT keeps two seconds, and setting a time through
/// seconds as a floating point number can lose a millisecond.
const TIME_TOLERANCE_MS: u64 = 2_000;

impl ItemMark {
    pub fn of(entry: &Entry) -> Self {
        Self {
            kind: entry.kind,
            size: entry.size,
            mtime_ms: entry.mtime_ms,
            identity: entry.identity.clone(),
            born: entry.born.clone(),
        }
    }

    /// Whether `entry` is still what the mark was taken of. The identity is left out: some network
    /// and FUSE filesystems number an unchanged file anew.
    pub fn is_unchanged(&self, entry: &Entry) -> bool {
        entry.kind == self.kind && entry.size == self.size && entry.mtime_ms == self.mtime_ms
    }

    /// Same kind, size and time; a link is made anew when it is copied, so its time says nothing.
    fn looks_like(&self, entry: &Entry) -> bool {
        entry.kind == self.kind
            && (self.kind == EntryKind::Symlink
                || entry.size == self.size
                    && entry.mtime_ms.abs_diff(self.mtime_ms) <= TIME_TOLERANCE_MS)
    }

    fn has_identity_of(&self, entry: &Entry) -> bool {
        self.identity.is_some() && self.identity == entry.identity
    }

    /// Whether both creation times are known and equal, or `None` when one is not known.
    fn born_with(&self, entry: &Entry) -> Option<bool> {
        Some(self.born.as_ref()? == entry.born.as_ref()?)
    }
}

impl StepIntent {
    /// The intent to take `source` to a target where `replaced` stands now (`None`: nothing).
    pub fn new(source: &Entry, replaced: Option<&Entry>) -> Self {
        let source = ItemMark::of(source);
        Self {
            lookalike: replaced.is_some_and(|replaced| source.looks_like(replaced)),
            source,
            emptied: false,
            copied: false,
        }
    }

    /// Whether the item at the step's target (`None`: nothing) is the one the step was about to put
    /// there. `source` is what the source's path holds now. The source itself at the target proves a
    /// rename once it has left its path; while it is still there, the target is another hard link of
    /// the same file.
    ///
    /// Kind, size and time alone are a likeness, which a file of the user's can have too: while the
    /// source is there, compare the contents before removing it or leaving the step out.
    pub fn has_landed(&self, target: Option<&Entry>, source: Option<&Entry>) -> bool {
        let Some(target) = target else {
            return false;
        };
        if self.emptied {
            return source.is_none() && target.kind == EntryKind::Directory;
        }
        if self.was_renamed(target, source) {
            return true;
        }
        // Certainly another item, which got the file number of the marked one.
        let reused_number =
            self.source.has_identity_of(target) && self.source.born_with(target) == Some(false);
        !reused_number && (!self.lookalike || self.copied) && self.source.looks_like(target)
    }

    /// Whether the item itself is at the target. A later step may have put another item under the
    /// name the source had: that one must not be taken for the source and moved over it. An equal
    /// identity alone proves nothing, because a filesystem gives the number of a deleted file to a
    /// new one: the creation time has to be equal too or, where it is not known, everything else an
    /// unchanged item keeps.
    pub fn was_renamed(&self, target: &Entry, source: Option<&Entry>) -> bool {
        let left = source.is_none_or(|source| {
            source.identity.is_some() && source.identity != self.source.identity
        });
        self.source.has_identity_of(target)
            && left
            && self
                .source
                .born_with(target)
                .unwrap_or_else(|| self.source.is_unchanged(target))
    }
}
