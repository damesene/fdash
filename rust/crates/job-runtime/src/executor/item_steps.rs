//! Counterpart of `packages/job-runtime/src/executor/item-steps.ts`.

use fdash_application::ports::RenameOptions;
use fdash_domain::{DomainError, DomainErrorCode, Entry, EntryKind, VfsPath};

use super::execution_state::{ExecutionState, error_at};
use super::same_contents::link_target;
use super::step_window::{PreparedStep, StepAction, StepEnd};
use super::temporary_file::make_temporary;

/// Renames an item, in its root or to another one on the same device. `UNSUPPORTED` when no rename
/// leads there (another device or mount inside a root).
pub(super) fn rename_to(
    state: &ExecutionState<'_>,
    from: &VfsPath,
    to: &VfsPath,
    overwrite: bool,
) -> Result<(), DomainError> {
    let options = RenameOptions {
        overwrite,
        confine_to: None,
    };
    if from.root_key() == to.root_key() {
        return state.provider(from)?.rename(from, to, &options);
    }
    state.input.roots.rename_across_roots(from, to, &options)
}

/// Whether the item can be a folder on the way to other items: a link may lead to one. The names of the
/// waiting steps do not tell, because the folder may have another path for them. So such an item goes
/// only after them, and what follows is decided only after it went.
pub(super) fn may_hold_items(entry: &Entry) -> bool {
    matches!(entry.kind, EntryKind::Directory | EntryKind::Symlink)
}

impl ExecutionState<'_> {
    /// Runs the waiting steps before a whole operation takes `source`, if it may hold their files: they
    /// change the time of a folder, by which a resumed job may have to know it, so it is looked up
    /// again.
    pub(super) fn settle_items_in(
        &mut self,
        source: &mut Result<Entry, DomainError>,
    ) -> Result<(), DomainError> {
        if let Ok(entry) = source
            && may_hold_items(entry)
            && self.window.is_waiting()
        {
            self.run_steps()?;
            *source = self.stat(&entry.path);
        }
        Ok(())
    }

    /// [`ExecutionState::add_step`]; one that `goes_alone` runs after the waiting steps, and nothing is
    /// decided before it ran: the paths below a folder change with it.
    pub(super) fn add_whole_step(
        &mut self,
        step: PreparedStep,
        goes_alone: bool,
    ) -> Result<(), DomainError> {
        if !goes_alone {
            return self.add_step(step);
        }
        self.run_steps()?;
        self.add_step(step)?;
        self.run_steps()
    }
}

/// Does what the step was prepared for, up to the removal of a copied source. `partial` is the
/// temporary file next to the target, absent when the target is a root.
pub(super) fn run_action(
    state: &mut ExecutionState<'_>,
    step: &PreparedStep,
    partial: Option<&VfsPath>,
) -> Result<StepEnd, DomainError> {
    let target = &step.target;
    let rename = |state: &ExecutionState<'_>| {
        rename_to(state, &step.source.path, &target.to, target.overwrite)
    };
    match &step.action {
        StepAction::Rename => rename(state).map(|()| StepEnd::Renamed),
        StepAction::Copy => copy_item(state, step, partial),
        StepAction::Move => match rename(state) {
            Ok(()) => Ok(StepEnd::Renamed),
            Err(error) if error.code == DomainErrorCode::Unsupported => {
                let size = step.source.size.unwrap_or(0);
                state.progress.add_totals(0, size);
                copy_item(state, step, partial)
            }
            Err(error) => Err(error),
        },
        StepAction::Finish(_) => {
            let partial = partial.ok_or_else(|| invalid_target(&target.to))?;
            state.refuse_copy_that_is_its_source(&step.source.path, target, partial)?;
            state.progress.add_bytes(step.source.size.unwrap_or(0));
            Ok(StepEnd::Copied)
        }
    }
}

fn copy_item(
    state: &mut ExecutionState<'_>,
    step: &PreparedStep,
    partial: Option<&VfsPath>,
) -> Result<StepEnd, DomainError> {
    let source = &step.source;
    if !can_copy(state, source, &step.target.to) {
        let message = match source.kind {
            EntryKind::Symlink => "Skipped a link whose target is outside the target's root",
            _ => "Skipped an item that is not a file, folder or link",
        };
        state.warn(message, &source.path);
        return Ok(StepEnd::Kept);
    }
    let partial = partial.ok_or_else(|| invalid_target(&step.target.to))?;
    if source.kind == EntryKind::File {
        state.copy_file(step, partial)?;
    } else {
        copy_link(state, step, partial)?;
    }
    Ok(StepEnd::Copied)
}

/// Whether a copy of the item can be made at `to`: only of files and links. A symlink is recreated
/// only when the target's root supports links and the link's target lies in that root; otherwise it is
/// skipped with a warning (brief 7.5). A link is never followed.
pub(super) fn can_copy(state: &ExecutionState<'_>, entry: &Entry, to: &VfsPath) -> bool {
    match entry.kind {
        EntryKind::File => true,
        EntryKind::Symlink => {
            link_target(entry).is_some_and(|target| target.root_key() == to.root_key())
                && state
                    .provider(to)
                    .is_ok_and(|provider| provider.capabilities().supports_symlinks)
        }
        EntryKind::Directory | EntryKind::Other => false,
    }
}

/// Through a partial name like a file, so a failure leaves what is at the target as it was.
fn copy_link(
    state: &mut ExecutionState<'_>,
    step: &PreparedStep,
    partial: &VfsPath,
) -> Result<(), DomainError> {
    let provider = state.provider(&step.target.to)?;
    let nowhere = || DomainError::new(DomainErrorCode::NotFound, "The link leads nowhere");
    let link_target = link_target(&step.source).ok_or_else(nowhere)?;
    make_temporary(&*provider, partial, || {
        provider.symlink(partial, link_target)
    })?;
    state.put_in_place(&step.source.path, partial, &step.target)
}

pub(super) fn invalid_target(target: &VfsPath) -> DomainError {
    let message = "A root cannot be a target";
    error_at(DomainErrorCode::ValidationError, message, target)
}
