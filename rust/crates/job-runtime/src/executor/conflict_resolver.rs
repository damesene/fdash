//! What to do with an item whose target exists, by the policy or the user's answer.

use fdash_application::{ConflictQuestion, Question};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, Entry, EntryKind, VfsPath,
    numbered_names, path_key,
};

use super::execution_state::{ExecutionState, SkipReason, error_at, is_case_sensitive};
use super::file_copy::cycle;
use super::item_steps::invalid_target;

/// What happens to the source.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Taking {
    Copy,
    Move,
    /// Onto the item's own entry it changes at most the case of its name.
    Rename,
    /// There is no source: its `path` is only where the content goes.
    Content,
}

/// Where an item goes, whose target may exist.
#[derive(Debug, Clone)]
pub(super) struct Destination {
    pub(super) to: VfsPath,
    pub(super) overwrite: bool,
    pub(super) existing: Option<Entry>,
    /// The existing target is the source itself under another case of its name.
    pub(super) is_source: bool,
}

impl Destination {
    /// A name nothing stands at.
    pub(super) fn free(to: VfsPath) -> Self {
        Self {
            to,
            overwrite: false,
            existing: None,
            is_source: false,
        }
    }
}

/// What to do with one item whose target may exist.
#[derive(Debug, Clone)]
pub(super) enum Decision {
    Write(Box<Destination>),
    Skip(SkipReason),
}

/// The answer of the user that holds for every other conflict of the job.
#[derive(Debug, Default)]
pub(super) struct ConflictAnswers {
    for_all: Option<ConflictResolution>,
}

/// Candidates tried for the `rename` policy before giving up: numbers 2 to 9,999.
const MAX_NUMBERED_NAMES: usize = 9_998;

impl ExecutionState<'_> {
    /// Applies the plan's conflict policy (brief 7.5) to `source` going to `to`. With `ask` the
    /// user is asked. Two folders never conflict (the copy merges); a folder
    /// is never replaced by a file or the other way round (`ALREADY_EXISTS` when the decision is to
    /// overwrite). An existing target that is the source itself is no conflict either: a rename or
    /// move to another case of the name goes on, anything else is refused (`CYCLE`), also when links
    /// or overlapping roots hide that both paths lead to one item. Replacing it would lose it.
    /// An existing item that must stay (`KeptSources`) is never replaced, and nobody is asked.
    pub(super) fn decide(
        &mut self,
        source: &Entry,
        to: &VfsPath,
        taking: Taking,
    ) -> Result<Decision, DomainError> {
        let mut destination = Destination::free(to.clone());
        let existing = match self.stat(to) {
            Err(error) if error.code == DomainErrorCode::NotFound => {
                return Ok(Decision::Write(destination.into()));
            }
            existing => existing?,
        };
        if taking != Taking::Content && self.is_one_item(source, &existing)? {
            if !changes_case_only(&source.path, to, taking) {
                return Err(onto_itself(&source.path, to));
            }
            destination.is_source = true;
            destination.existing = Some(existing);
            return Ok(Decision::Write(destination.into()));
        }
        let are_folders = [source, &existing].map(|entry| entry.kind == EntryKind::Directory);
        if are_folders == [true, true] {
            destination.existing = Some(existing);
            return Ok(Decision::Write(destination.into()));
        }
        let may_replace = !matches!(
            self.input.plan.conflict_policy,
            ConflictPolicy::Rename | ConflictPolicy::Skip
        );
        if may_replace && self.must_keep(to) {
            return Ok(Decision::Skip(SkipReason::Kept));
        }
        match self.resolution(source, &existing)? {
            ConflictResolution::Skip => return Ok(Decision::Skip(SkipReason::Chosen)),
            ConflictResolution::Overwrite if are_folders != [false, false] => {
                let message = "A folder and a file cannot replace each other";
                return Err(error_at(DomainErrorCode::AlreadyExists, message, to));
            }
            ConflictResolution::Overwrite => {
                destination.overwrite = true;
                destination.existing = Some(existing);
            }
            ConflictResolution::Rename => destination.to = self.free_name(to)?,
        }
        Ok(Decision::Write(destination.into()))
    }

    /// Whether both paths lead to one directory entry; two hard links are two.
    pub(super) fn is_one_item(
        &self,
        source: &Entry,
        existing: &Entry,
    ) -> Result<bool, DomainError> {
        if source.identity != existing.identity {
            return Ok(false);
        }
        if source.identity.is_none() {
            return Ok(self.is_one_path(&source.path, &existing.path));
        }
        self.input.roots.same_entry(&source.path, &existing.path)
    }

    /// Without identities only the paths can tell, with the root's case rules.
    fn is_one_path(&self, a: &VfsPath, b: &VfsPath) -> bool {
        let case_sensitive = is_case_sensitive(self.input, a);
        path_key(a, case_sensitive) == path_key(b, case_sensitive)
    }

    fn resolution(
        &mut self,
        source: &Entry,
        existing: &Entry,
    ) -> Result<ConflictResolution, DomainError> {
        match self.input.plan.conflict_policy {
            ConflictPolicy::Overwrite => Ok(ConflictResolution::Overwrite),
            ConflictPolicy::Rename => Ok(ConflictResolution::Rename),
            ConflictPolicy::OverwriteIfNewer if source.mtime_ms > existing.mtime_ms => {
                Ok(ConflictResolution::Overwrite)
            }
            ConflictPolicy::Skip | ConflictPolicy::OverwriteIfNewer => Ok(ConflictResolution::Skip),
            ConflictPolicy::Ask => {
                if let Some(resolution) = self.conflicts.for_all {
                    return Ok(resolution);
                }
                let answer = self.ask(Question::Conflict(ConflictQuestion {
                    source: source.path.clone(),
                    target: existing.path.clone(),
                    source_size: source.size,
                    target_size: existing.size,
                    source_mtime_ms: Some(source.mtime_ms),
                    target_mtime_ms: Some(existing.mtime_ms),
                }))?;
                if answer.apply_to_all {
                    self.conflicts.for_all = Some(answer.resolution);
                }
                Ok(answer.resolution)
            }
        }
    }

    /// `name (2).ext`, `name (3).ext`, ... : the first that does not exist, after the steps before,
    /// which may take one of them, ran.
    fn free_name(&mut self, to: &VfsPath) -> Result<VfsPath, DomainError> {
        let (Some(parent), Some(name)) = (to.parent(), to.name()) else {
            return Err(invalid_target(to));
        };
        self.run_steps()?;
        for numbered in numbered_names(name).take(MAX_NUMBERED_NAMES) {
            let candidate = parent.child(&numbered);
            match self.stat(&candidate) {
                Err(error) if error.code == DomainErrorCode::NotFound => return Ok(candidate),
                found => found?,
            };
        }
        let message = "No free numbered name was found";
        Err(error_at(DomainErrorCode::AlreadyExists, message, to))
    }
}

/// A rename or move inside one folder to a name that differs from the old one at most in case.
fn changes_case_only(from: &VfsPath, to: &VfsPath, taking: Taking) -> bool {
    matches!(taking, Taking::Rename | Taking::Move)
        && from.parent().is_some()
        && from.parent() == to.parent()
        && from.name() != to.name()
}

pub(super) fn onto_itself(from: &VfsPath, to: &VfsPath) -> DomainError {
    cycle("The item is already in this folder", from, to)
}
