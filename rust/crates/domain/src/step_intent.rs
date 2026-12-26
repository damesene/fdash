//! What a job records before a step, so that a resumed job can prove whether the step was done.

use crate::entry::{Entry, EntryKind};
use crate::file_edit::Sha256Sum;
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
    /// `Entry::born_uncertain`.
    pub born_uncertain: bool,
}

/// What the creation times of a marked item and an entry of the same filesystem say.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BornMatch {
    /// One is missing.
    Unknown,
    Same,
    /// They differ, but may both be change times, and then the same item changed.
    Unsure,
    Other,
}

/// What a job recorded durably before it began a step, so a resumed job can tell a step it did from
/// one it did not (brief 7.4). Without it, a source that is gone and a target that exists would only
/// be a guess.
#[derive(Debug, Clone, PartialEq, Eq)]
#[expect(clippy::struct_excessive_bools, reason = "each is a fact of its own")]
pub struct StepIntent {
    /// The item the step takes to its target.
    pub source: ItemMark,
    /// The step puts its item in the place of another one, which is lost.
    pub replaced: bool,
    /// The target held an item of the source's kind, size and time before the step, so finding one
    /// there later proves nothing.
    pub lookalike: bool,
    /// Everything of a moved folder is at the target and recorded; only its emptied source was left
    /// to remove.
    pub emptied: bool,
    /// The copy of a moved file is at the target and on disk, only the source was left to remove:
    /// what looks like the source there is the copy, also when the target held a `lookalike` before. Recorded
    /// only for a `lookalike` or a weak proof.
    pub copied: bool,
    /// What an equal file number and creation time say later. Judged when the intent is made.
    pub proof: Proof,
    /// Only of an edit (ADR-0049), whose new file is made from the old one and may look like it.
    pub edit: Option<EditMarks>,
}

/// What tells the new file of an edit from the old one, recorded once the new one is complete and before
/// it takes the name. An edit without them did not get that far.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditMarks {
    /// Of all bytes of the new file.
    pub result: Sha256Sum,
    pub old: ItemMark,
}

/// Whether an equal file number and creation time prove that an item is the marked one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Proof {
    Strong,
    /// Once the item has gone, a new file under its name may have both (`may_repeat`).
    Weak,
}

impl Proof {
    pub fn weak_if(is_weak: bool) -> Self {
        if is_weak { Self::Weak } else { Self::Strong }
    }

    pub fn is_weak(self) -> bool {
        self == Self::Weak
    }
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
            born_uncertain: entry.born_uncertain,
        }
    }

    /// Whether `entry` is still what the mark was taken of. The identity is left out: some network
    /// and FUSE filesystems number an unchanged file anew.
    pub fn is_unchanged(&self, entry: &Entry) -> bool {
        entry.kind == self.kind && entry.size == self.size && entry.mtime_ms == self.mtime_ms
    }

    /// Same kind, size and time; a link is made anew when it is copied, so its time says nothing.
    pub fn looks_like(&self, entry: &Entry) -> bool {
        entry.kind == self.kind
            && (self.kind == EntryKind::Symlink
                || entry.size == self.size
                    && entry.mtime_ms.abs_diff(self.mtime_ms) <= TIME_TOLERANCE_MS)
    }

    /// Whether `entry` is certainly the marked item, changed or not. Ask this, not whether it is
    /// another one, before something is given up for it: a filesystem gives the number of a deleted
    /// file to the next one.
    pub fn is_marked_item(&self, entry: &Entry) -> bool {
        !self.has_other_number(entry) && self.compare_born(entry) == BornMatch::Same
    }

    /// Whether something shows that `entry` is another item than the marked one, certain or not.
    pub fn may_be_other_item(&self, entry: &Entry) -> bool {
        let differs = matches!(
            self.compare_born(entry),
            BornMatch::Other | BornMatch::Unsure
        );
        differs || self.has_other_number(entry)
    }

    fn has_identity_of(&self, entry: &Entry) -> bool {
        self.identity.is_some() && self.identity == entry.identity
    }

    fn has_other_number(&self, entry: &Entry) -> bool {
        self.identity.is_some() && entry.identity.is_some() && self.identity != entry.identity
    }

    /// Whether `entry` is certainly another item that got the file number of the marked one.
    fn has_reused_number(&self, entry: &Entry) -> bool {
        self.has_identity_of(entry) && self.compare_born(entry) == BornMatch::Other
    }

    /// A single certain creation time shows that the filesystem keeps them, so the other is one too,
    /// uncertain or not.
    fn compare_born(&self, entry: &Entry) -> BornMatch {
        match (&self.born, &entry.born) {
            (Some(marked), Some(now)) if marked == now => BornMatch::Same,
            (Some(_), Some(_)) if self.born_uncertain && entry.born_uncertain => BornMatch::Unsure,
            (Some(_), Some(_)) => BornMatch::Other,
            _ => BornMatch::Unknown,
        }
    }
}

const NS_PER_MS: i128 = 1_000_000;
/// An item created longer ago than this got its time in an earlier step of any filesystem's clock.
const FRESH_MS: i64 = 2_000;
/// The precision of creation times on FAT and exFAT.
const COARSE_NS: i128 = 10 * NS_PER_MS;

/// Whether a new item may get the creation time `born` of one that goes away after `now`:
/// - it was created just now (or in the future, by a wrong clock), so both may fall into one step of
///   the filesystem's clock;
/// - it is a whole number of 10 ms, as every one on FAT and exFAT is. There Windows gives a new file
///   the creation time of the one that had its name up to 15 s before, and FAT numbers files by their
///   place in the folder. Elsewhere a time is that round only by chance or because a program set it.
fn may_repeat(born: Option<&str>, now: i64) -> bool {
    born.is_some_and(|born| {
        nanoseconds(born).is_none_or(|time| {
            is_coarse(time) || time > i128::from(now.saturating_sub(FRESH_MS)) * NS_PER_MS
        })
    })
}

fn nanoseconds(born: &str) -> Option<i128> {
    let is_number = !born.is_empty() && born.bytes().all(|byte| byte.is_ascii_digit());
    is_number.then(|| born.parse().ok()).flatten()
}

fn is_coarse(time: i128) -> bool {
    time % COARSE_NS == 0
}

impl StepIntent {
    /// The intent to take a folder. Never a weak proof: what a folder holds is decided one by one, and
    /// only an empty one is removed.
    pub fn of_folder(folder: &Entry) -> Self {
        Self {
            source: ItemMark::of(folder),
            replaced: false,
            lookalike: false,
            emptied: false,
            copied: false,
            proof: Proof::Strong,
            edit: None,
        }
    }

    /// The intent, made at `now`, to take `source` to a target where `replaced` stands (`None`:
    /// nothing).
    pub fn new(source: &Entry, replaced: Option<&Entry>, now: i64) -> Self {
        let source = ItemMark::of(source);
        Self {
            proof: Proof::weak_if(may_repeat(source.born.as_deref(), now)),
            replaced: replaced.is_some(),
            lookalike: replaced.is_some_and(|replaced| source.looks_like(replaced)),
            source,
            emptied: false,
            copied: false,
            edit: None,
        }
    }

    /// The intent, made at `now`, to put `new` with the content `result` in the place of `old`.
    pub fn of_edit(new: &Entry, old: &Entry, result: Sha256Sum, now: i64) -> Self {
        let old_mark = ItemMark::of(old);
        Self {
            edit: Some(EditMarks {
                result,
                old: old_mark,
            }),
            ..Self::new(new, Some(old), now)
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
        !self.source.has_reused_number(target)
            && (!self.lookalike || self.copied)
            && self.source.looks_like(target)
    }

    /// Whether the item at the source's path may be another one although its number and creation time
    /// are those of the marked item: they are a weak proof, and the marked item may have gone to
    /// `target`. That is so when its copy was recorded as made, or when it may have been renamed on FAT:
    /// a rename changes the number there and keeps the creation time. Elsewhere it keeps the number too
    /// (`was_renamed`), and an equal creation time only shows that both items were made in one step of
    /// the clock. Ask it only of a source that no longer is as it was marked, or of one whose contents
    /// differ from what is at the target.
    pub fn may_have_gone(&self, target: &Entry) -> bool {
        let may_be_renamed = || {
            let born = self.source.born.as_deref();
            born.and_then(nanoseconds).is_some_and(is_coarse) && target.born.as_deref() == born
        };
        self.proof.is_weak() && (self.copied || may_be_renamed())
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
            && match self.source.compare_born(target) {
                BornMatch::Same => true,
                BornMatch::Other => false,
                BornMatch::Unknown | BornMatch::Unsure => self.source.is_unchanged(target),
            }
    }
}

/// Which folder has the name of the one a step was about to rename as a whole.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderAtSource {
    /// The one that was recorded, so the rename did not happen.
    Recorded,
    /// Another one: the recorded one is at the target.
    Other,
    /// It cannot be told, so the target may hold all that is left of the recorded one.
    Unsure,
}

impl StepIntent {
    /// What the name `source` was found at holds, while `target` is another folder. The number says less than
    /// for a file, because a rename on FAT changes it; the creation time goes with the folder. A target
    /// with another creation time proves nothing: a filesystem may give a renamed item the one of the
    /// item that had its name before.
    pub fn folder_at_source(&self, source: &Entry, target: &Entry) -> FolderAtSource {
        let is_at_target = self.source.compare_born(target) == BornMatch::Same;
        if is_at_target && self.source.compare_born(source) == BornMatch::Other {
            FolderAtSource::Other
        } else if !is_at_target && self.source.is_marked_item(source) {
            FolderAtSource::Recorded
        } else {
            FolderAtSource::Unsure
        }
    }
}

/// Whether a file or link still looks like the item it was copied from: kind, size and time, for a
/// link its target. An edit that keeps the size and the time does not show.
pub fn looks_copied(source: &Entry, copy: &Entry) -> bool {
    let is_link = |entry: &Entry| entry.kind == EntryKind::Symlink;
    if is_link(source) && is_link(copy) {
        let target = |entry: &Entry| entry.symlink.as_ref().and_then(|link| link.target.clone());
        let wanted = target(source);
        return wanted.is_none() || target(copy) == wanted;
    }
    ItemMark::of(source).looks_like(copy)
}

/// Whether two lookups of one path found the same item, unchanged. A new item can get the number,
/// size and time of the one it replaced, but not its creation time (where that is known).
pub fn is_same_item(before: &Entry, now: &Entry) -> bool {
    ItemMark::of(before).is_unchanged(now)
        && before.identity == now.identity
        && before.born == now.born
}
