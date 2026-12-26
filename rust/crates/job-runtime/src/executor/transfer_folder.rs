//! Copies or moves a folder with everything in it.

use std::slice;

use fdash_domain::{DomainError, DomainErrorCode, Entry, StepEnding, VfsPath};

use super::conflict_resolver::{Decision, Destination};
use super::execution_state::StepPaths;
use super::folder_markers::MarkedTarget;
use super::into_itself::{TransferMode, into_itself, is_one_of, target_folders_of};
use super::item_steps::rename_to;
use super::scanner::TreeScan;
use super::step_window::Tally;
use super::transfer_item::{Item, Transfer};

impl Transfer<'_, '_> {
    /// A folder: renamed as a whole when it can be, otherwise its contents go one by one into the
    /// target folder. `is_resumed` when an earlier attempt already chose and made the target folder
    /// `to`.
    pub(super) fn transfer_folder(
        &mut self,
        item: &Item,
        entry: &Entry,
        to: &VfsPath,
        is_resumed: bool,
    ) -> Result<(), DomainError> {
        self.state.run_steps()?;
        if item.is_whole() {
            let folders = target_folders_of(self.state, self.mode, entry, to)?;
            self.target_folders.extend(folders);
        }
        let is_target = self.is_marked(item, entry)? || is_one_of(entry, &self.target_folders);
        if is_target {
            return Err(into_itself(self.mode, &entry.path, to));
        }
        let Destination {
            to: target,
            existing,
            is_source,
            ..
        } = match self.state.decide(entry, to, self.taking())? {
            Decision::Write(destination) => *destination,
            Decision::Skip(reason) => return self.skip(item, to, None, reason),
        };
        let moves = self.mode == TransferMode::Move;
        if moves && self.state.input.roots.same_device(&item.from, &target) {
            let is_free = !is_resumed && (existing.is_none() || is_source);
            if is_free && self.rename_folder(item, entry, &target)? {
                return Ok(());
            }
            self.count_contents(item, entry, &target)?;
        } else if item.is_whole() && self.state.unmarked.contains(&self.index) {
            let mut tree = TreeScan {
                transfer: Some((self.mode, &self.target_folders)),
                ..TreeScan::new(self.index)
            };
            tree.scan_into(self.state, &entry.path, &target, None)?;
        }
        if let Some(existing) = &existing {
            self.target_folders.extend(existing.identity.clone());
        } else {
            // Only a name of its own has to be found again; the asked one is found by asking again.
            if target != item.requested {
                self.state.intend(&[self.intended(item, entry, &target)])?;
            }
            self.state.check_cancelled()?;
            self.state.provider(&target)?.mkdir(&target, None)?;
        }
        if item.is_whole()
            && let Err(error) = self.mark_target(item, entry, &target)
        {
            if existing.is_none() {
                // The folder just made, still empty.
                let _removed = self.state.provider(&target)?.remove(&target, false);
            }
            return Err(error);
        }
        if existing.is_none() {
            self.state.folder_made(self.index, &target);
        }
        self.transfer_contents(item, entry, &target)
    }

    fn is_marked(&self, item: &Item, entry: &Entry) -> Result<bool, DomainError> {
        self.state
            .is_marked(self.marker, &entry.path, &item.relative)
    }

    /// Marks the target folder for the time its contents come, and refuses it when it is the source.
    fn mark_target(
        &mut self,
        item: &Item,
        entry: &Entry,
        target: &VfsPath,
    ) -> Result<(), DomainError> {
        if item.from.mount().is_some() {
            return Ok(());
        }
        self.marker = Some(self.state.mark(MarkedTarget {
            operation_index: self.index,
            folder: target.clone(),
            merged_from: Some(item.from.clone()),
        })?);
        let refused = match self.is_marked(item, entry) {
            Ok(false) => return Ok(()),
            Ok(true) => into_itself(self.mode, &entry.path, target),
            Err(error) => error,
        };
        self.state.remove_marker(self.marker);
        Err(refused)
    }

    fn transfer_contents(
        &mut self,
        item: &Item,
        entry: &Entry,
        target: &VfsPath,
    ) -> Result<(), DomainError> {
        let tally = Tally::default();
        for child in self.state.list(&entry.path)? {
            let Some(name) = child.path.name() else {
                continue;
            };
            if self.state.markers.is_marker(&child.path) {
                continue;
            }
            let relative = [&*item.relative, slice::from_ref(name)].concat();
            let to = target.child(name);
            let below = Item::new(self.index, child.path, to, relative, tally.clone());
            self.transfer_item(&below)?;
        }
        self.state.run_steps()?;
        self.state.progress.add_items(1);
        let moves = self.mode == TransferMode::Move;
        let refusal = self.state.markers.refusal(self.marker);
        let unproven = refusal.filter(|_| moves).cloned();
        // Before the operation counts as ended: until then the server knows which temporary file stands.
        if item.is_whole() {
            self.state.remove_marker(self.marker);
        }
        if tally.is_partly() {
            item.tally.set_partly();
            // Ended all the same: a later operation may take the folder with what stayed in it.
            self.end_whole(item, target);
            return Ok(());
        }
        // No folder took the marker, so nothing shows that this one is not the target under another path.
        if let Some(unproven) = unproven {
            return Err(unproven);
        }
        if moves {
            // The folder of a whole operation is not found again by listing one above it.
            if item.is_whole() {
                let mut step = self.intended(item, entry, target);
                step.intent.emptied = true;
                self.state.intend(&[step])?;
            }
            self.state
                .provider(&entry.path)?
                .remove(&entry.path, false)?;
            self.state.folder_removed(self.index, &entry.path);
        }
        self.end_whole(item, target);
        Ok(())
    }

    /// Records that all of an operation on a folder was done, so a continued job need not find it again.
    fn end_whole(&mut self, item: &Item, target: &VfsPath) {
        if item.is_whole() {
            let from = Some(&item.from);
            let started = self
                .state
                .start_step(self.index, &item.step_ref, from, None);
            let paths = StepPaths::between(&item.from, target).ending(StepEnding::Walked);
            self.state.record_done(&started, paths, 0);
        }
    }

    /// One rename of the whole folder; false when it must be walked instead (another device or mount).
    fn rename_folder(
        &mut self,
        item: &Item,
        entry: &Entry,
        to: &VfsPath,
    ) -> Result<bool, DomainError> {
        self.state.intend(&[self.intended(item, entry, to)])?;
        let from = Some(&item.from);
        let started = self
            .state
            .start_step(self.index, &item.step_ref, from, None);
        let paths = StepPaths::between(&item.from, to);
        match rename_to(self.state, &item.from, to, false) {
            Ok(()) => {
                let paths = paths.ending(StepEnding::Renamed);
                self.state.finish_step(&started, paths, 0);
                Ok(true)
            }
            Err(error) if error.code == DomainErrorCode::Unsupported => Ok(false),
            Err(error) => {
                self.state.fail_step(&started, paths, &error);
                Err(error)
            }
        }
    }

    /// Work found only now: the contents of a folder that was counted as a single rename.
    fn count_contents(
        &mut self,
        item: &Item,
        entry: &Entry,
        target: &VfsPath,
    ) -> Result<(), DomainError> {
        let mut tree = TreeScan {
            counts_bytes: true,
            transfer: Some((self.mode, &self.target_folders)),
            ..TreeScan::new(self.index)
        };
        if item.is_whole() {
            tree.scan_into(self.state, &entry.path, target, None)?;
        } else {
            tree.scan(self.state, &entry.path, None, &item.relative, None)?;
        }
        let items = tree.items.saturating_sub(1);
        self.state.progress.add_totals(items, tree.bytes);
        Ok(())
    }
}
