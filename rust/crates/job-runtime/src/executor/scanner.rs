//! Finds out how much a plan has to do, before anything is changed.

use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, EntryName, FileEdit, Operation, StepRef,
    VfsPath,
};

use super::execution_state::ExecutionState;
use super::folder_markers::{FolderMarker, MarkedTarget};
use super::into_itself::{TargetFolders, TransferMode, into_itself, is_one_of, target_folders_of};

/// What a plan has to do.
#[derive(Debug, Default)]
pub(super) struct PlanTotals {
    pub(super) items: u64,
    pub(super) bytes: u64,
    /// For the free-space check, by the root.
    spaces: Vec<Space>,
}

/// What the plan writes into one root.
#[derive(Debug)]
struct Space {
    /// The first target there.
    target: VfsPath,
    /// From copies and moves across devices.
    incoming: u64,
    /// How much the edits so far make their files larger, negative when smaller.
    growth: i128,
    /// The most the edits need at once: a file is there twice while it is replaced.
    peak: u64,
}

impl PlanTotals {
    fn add_incoming(&mut self, target: &VfsPath, bytes: u64) {
        let space = self.space_in(target);
        space.incoming = space.incoming.saturating_add(bytes);
    }

    fn add_edit(&mut self, edit: &FileEdit) {
        let space = self.space_in(&edit.path);
        let new_size = i128::from(edit.new_size());
        let needed = u64::try_from(space.growth + new_size).unwrap_or(0);
        space.peak = space.peak.max(needed);
        space.growth += new_size - i128::from(edit.expected.size);
    }

    fn space_in(&mut self, target: &VfsPath) -> &mut Space {
        let known = |space: &Space| space.target.root_key() == target.root_key();
        let index = self.spaces.iter().position(known);
        let index = index.unwrap_or(self.spaces.len());
        if index == self.spaces.len() {
            self.spaces.push(Space {
                target: target.clone(),
                incoming: 0,
                growth: 0,
                peak: 0,
            });
        }
        #[expect(clippy::indexing_slicing, reason = "it is there or was added above")]
        &mut self.spaces[index]
    }

    /// The first target in each root that receives bytes, and how many have to fit there.
    pub(super) fn space_needed(&self) -> impl Iterator<Item = (&VfsPath, u64)> {
        let spaces = self.spaces.iter();
        spaces.map(|space| (&space.target, space.incoming.saturating_add(space.peak)))
    }
}

/// The scan phase (brief 7.5): totals of all operations not completed in an earlier attempt, so
/// progress is meaningful. Cancellable between items. A same-device move counts as one item; if it
/// has to merge into an existing folder, the work found then is added to the totals.
///
/// It also checks every name the plan would write against the target root's name rules (G45),
/// before any byte is written: an item of a copy or move whose name the root refuses is asked about
/// (`InvalidName`; a skipped folder is not scanned further), a name the plan gives itself fails the
/// job with `INVALID_NAME`. A folder that would go into itself fails it with `CYCLE`. Items an earlier
/// attempt recorded count without their bytes and are not asked about again.
pub(super) fn scan_plan(state: &mut ExecutionState<'_>) -> Result<PlanTotals, DomainError> {
    let mut totals = PlanTotals::default();
    for (index, operation) in state.input.plan.operations.iter().enumerate() {
        if state.ended_before(&StepRef::new(index, &[])).is_some() {
            continue;
        }
        let (items, bytes) = match operation {
            Operation::Copy { from, to } | Operation::Move { from, to } => {
                let mode = match operation {
                    Operation::Copy { .. } => TransferMode::Copy,
                    _ => TransferMode::Move,
                };
                let (items, written) = scan_transfer(state, index, mode, from, to)?;
                if let Some(bytes) = written {
                    totals.add_incoming(to, bytes);
                }
                (items, written.unwrap_or(0))
            }
            Operation::Delete { path } => {
                let mut tree = TreeScan::new(index);
                tree.scan(state, path, None, &[], None)?;
                (tree.items, 0)
            }
            // Its name is on the disk already, so no rule is asked about it.
            Operation::EditFile(edit) => {
                totals.add_edit(edit);
                (1, edit.new_size())
            }
            Operation::Mkdir { .. }
            | Operation::Rename { .. }
            | Operation::WriteFile { .. }
            | Operation::Plugin(_) => {
                for target in operation.targets().iter() {
                    state.check_name(target)?;
                }
                let bytes = match operation {
                    Operation::WriteFile { content, .. } => u64::try_from(content.len()),
                    _ => Ok(0),
                };
                (1, bytes.unwrap_or(u64::MAX))
            }
        };
        totals.items = totals.items.saturating_add(items);
        totals.bytes = totals.bytes.saturating_add(bytes);
    }
    Ok(totals)
}

/// Items and bytes of one copy or move; no bytes for a move on one device, which writes none, so nobody
/// has to ask for free space.
fn scan_transfer(
    state: &mut ExecutionState<'_>,
    index: usize,
    mode: TransferMode,
    from: &VfsPath,
    to: &VfsPath,
) -> Result<(u64, Option<u64>), DomainError> {
    let source = state.stat(from).ok();
    // A folder that goes into itself is refused before anything changes; a missing source is left alone.
    let mut target_folders = match &source {
        Some(source) => target_folders_of(state, mode, source, to)?,
        None => TargetFolders::new(),
    };
    let is_folder = source.is_some_and(|source| source.kind == EntryKind::Directory);
    if is_folder {
        let existing = state.stat(to).ok();
        target_folders.extend(existing.and_then(|existing| existing.identity));
    }
    if mode == TransferMode::Move && state.input.roots.same_device(from, to) {
        let is_recorded = state.is_recorded(&StepRef::new(index, &[]));
        let goes = is_recorded || state.target_name(from, to)?.is_some();
        return Ok((u64::from(goes), None));
    }
    let mut tree = TreeScan {
        counts_bytes: true,
        transfer: Some((mode, &target_folders)),
        ..TreeScan::new(index)
    };
    if is_folder {
        tree.scan_into(state, from, to, Some(to))?;
    } else {
        tree.scan(state, from, Some(to), &[], None)?;
    }
    Ok((tree.items, Some(tree.bytes)))
}

/// A tree that is scanned: what for, and what was found.
#[derive(Debug)]
pub(super) struct TreeScan<'t> {
    pub(super) index: usize,
    /// Whether file bytes count.
    pub(super) counts_bytes: bool,
    /// For a copy or move: a folder of the tree that is one of these is refused.
    pub(super) transfer: Option<(TransferMode, &'t TargetFolders)>,
    /// Marks the folder written into: a folder of the tree that holds it is refused too.
    pub(super) marker: Option<FolderMarker>,
    pub(super) items: u64,
    pub(super) bytes: u64,
}

impl TreeScan<'_> {
    pub(super) fn new(index: usize) -> Self {
        Self {
            index,
            counts_bytes: false,
            transfer: None,
            marker: None,
            items: 0,
            bytes: 0,
        }
    }

    /// Scans the source folder of a whole operation with its target marked: the existing target folder
    /// or, before it is made, its parent. So a folder that would take in its own copy is refused before
    /// anything is made, also when nothing but the marker shows it. Where the parent takes no marker (an
    /// earlier operation makes it), the operation scans again when it runs
    /// (`ExecutionState::unmarked`). `to`: see [`Self::scan`].
    pub(super) fn scan_into(
        &mut self,
        state: &mut ExecutionState<'_>,
        path: &VfsPath,
        target: &VfsPath,
        to: Option<&VfsPath>,
    ) -> Result<(), DomainError> {
        let existing = state.stat(target);
        let is_merged = existing.is_ok_and(|existing| existing.kind == EntryKind::Directory);
        let folder = if is_merged {
            Some(target.clone())
        } else {
            target.parent()
        };
        if let Some(folder) = folder.filter(|_| path.mount().is_none()) {
            let mark = state.mark(MarkedTarget {
                operation_index: self.index,
                folder,
                merged_from: is_merged.then(|| path.clone()),
            });
            match mark {
                Ok(marker) => self.marker = Some(marker),
                Err(_) => {
                    state.unmarked.insert(self.index);
                }
            }
        }
        let scanned = self.scan(state, path, to, &[], None);
        state.remove_marker(self.marker.take());
        scanned
    }

    /// Adds a tree's items (and their bytes) to the totals; a missing item counts nothing. With `to`,
    /// where the tree is written, every name is checked against the target root's rules (G45); an item
    /// the user skips is not counted, nor anything below it. `listed`: see [`look_up`].
    pub(super) fn scan(
        &mut self,
        state: &mut ExecutionState<'_>,
        path: &VfsPath,
        to: Option<&VfsPath>,
        relative: &[EntryName],
        listed: Option<Entry>,
    ) -> Result<(), DomainError> {
        state.check_cancelled()?;
        // The items of a delete are no steps of their own.
        let step_ref = self.transfer.map(|_| StepRef::new(self.index, relative));
        let ended = |step_ref| state.ended_before(step_ref).is_some();
        if step_ref.as_ref().is_some_and(ended) {
            self.items += 1;
            return Ok(());
        }
        let entry = match look_up(state, path, listed) {
            Err(error) if error.code == DomainErrorCode::NotFound => return Ok(()),
            entry => entry?,
        };
        if let Some((mode, folders)) = self.transfer
            && is_one_of(&entry, folders)
        {
            return Err(into_itself(mode, path, to.unwrap_or(path)));
        }
        let begun = step_ref.and_then(|step_ref| state.begun_before(&step_ref));
        let target = match (begun, to) {
            (Some(begun), _) => Some(begun.target.clone()),
            (_, Some(to)) => match state.target_name(path, to)? {
                Some(target) => Some(target),
                None => return Ok(()),
            },
            (_, None) => None,
        };
        self.items += 1;
        if entry.kind == EntryKind::File && self.counts_bytes {
            self.bytes = self.bytes.saturating_add(entry.size.unwrap_or(0));
        }
        if entry.kind != EntryKind::Directory {
            return Ok(());
        }
        if let Some((mode, _)) = self.transfer
            && state.is_marked(self.marker, path, relative)?
        {
            return Err(into_itself(mode, path, to.unwrap_or(path)));
        }
        for child in state.list(path)? {
            let Some(name) = child.path.name().cloned() else {
                continue;
            };
            if state.markers.is_marker(&child.path) {
                continue;
            }
            let below = target.as_ref().map(|target| target.child(&name));
            let relative = [relative, &[name]].concat();
            let path = child.path.clone();
            self.scan(state, &path, below.as_ref(), &relative, Some(child))?;
        }
        Ok(())
    }
}

/// An item of a folder just listed. Only a folder is looked up again: the listing has no identity, and
/// a folder may have become a link that must not be followed.
pub(super) fn look_up(
    state: &ExecutionState<'_>,
    path: &VfsPath,
    listed: Option<Entry>,
) -> Result<Entry, DomainError> {
    match listed {
        Some(entry) if entry.kind != EntryKind::Directory => Ok(entry),
        _ => state.stat(path),
    }
}
