//! Marks the folder an operation writes into, so that a walk of its source notices when it comes there.

use std::collections::{BTreeMap, VecDeque};
use std::slice;

use fdash_domain::{
    DomainError, DomainErrorCode, EntryKind, EntryName, StepRef, VfsPath, safe_name,
};

use super::execution_state::ExecutionState;
use super::temporary_file::remove_temporary;

/// The folder an operation writes into.
#[derive(Debug, Clone)]
pub(super) struct MarkedTarget {
    pub(super) operation_index: usize,
    pub(super) folder: VfsPath,
    /// The source folder that is merged into `folder`, when that exists: where `folder` refuses the
    /// marker, the folders both have are tried. Without it a refusal is an error.
    pub(super) merged_from: Option<VfsPath>,
}

/// Empty temporary files of the job in the folders one operation writes to. It names the marker of one
/// [`ExecutionState::mark`]; after the next one, or once it is removed, it says nothing any more.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct FolderMarker(u64);

/// Marks the folder an operation writes into, so a walk of the source notices when it meets that
/// folder under another path (see `FolderViews`). A folder the job may not write itself takes no
/// marker and gets no new items either, but folders below it may: there the first ones that accept a
/// marker are marked, which covers every place the merge can write to.
#[derive(Debug, Default)]
pub(super) struct FolderMarkers {
    /// At most one stands at a time: a scan removes its own before the contents go.
    standing: Option<Standing>,
    /// How many there were.
    made: u64,
}

/// A marker as it stands now.
#[derive(Debug)]
struct Standing {
    marker: FolderMarker,
    target: MarkedTarget,
    /// Its name by the depth of the marked folder below the target.
    names: BTreeMap<usize, EntryName>,
    paths: Vec<VfsPath>,
    /// Why the target folder itself has none.
    refused: Option<DomainError>,
}

/// A target folder to mark and the source folder that goes into it.
#[derive(Debug)]
struct Spot {
    folder: VfsPath,
    source: Option<VfsPath>,
    relative: Vec<EntryName>,
}

impl ExecutionState<'_> {
    pub(super) fn mark(&mut self, target: MarkedTarget) -> Result<FolderMarker, DomainError> {
        self.markers.made += 1;
        let marker = FolderMarker(self.markers.made);
        self.place_marker(marker, target)?;
        Ok(marker)
    }

    /// Whether the source folder `folder` at `relative` below the operation's source is written into.
    pub(super) fn is_marked(
        &self,
        marker: Option<FolderMarker>,
        folder: &VfsPath,
        relative: &[EntryName],
    ) -> Result<bool, DomainError> {
        let standing = marker.and_then(|marker| self.markers.standing(marker));
        let Some(standing) = standing.filter(|_| folder.mount().is_none()) else {
            return Ok(false);
        };
        // A marked folder found nearer to the source than it lies below the target is the source
        // merged into a folder above it, which ends. Found deeper, the target is in the source.
        for (_, name) in standing.names.range(..=relative.len()) {
            if self.holds(folder, name)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Runs `wait`, which may take days, with no marker in the user's folders. It comes back under a
    /// new name, because lookups of the old one may be remembered as missing.
    pub(super) fn without_marker<T>(
        &mut self,
        wait: impl FnOnce() -> Result<T, DomainError>,
    ) -> Result<T, DomainError> {
        let withdrawn = self.withdraw_marker();
        let waited = wait()?;
        if let Some((marker, target)) = withdrawn {
            self.place_marker(marker, target)?;
        }
        Ok(waited)
    }

    /// May be called more than once.
    pub(super) fn remove_marker(&mut self, marker: Option<FolderMarker>) {
        if marker.is_some_and(|marker| self.markers.standing(marker).is_some()) {
            self.withdraw_marker();
        }
    }

    fn withdraw_marker(&mut self) -> Option<(FolderMarker, MarkedTarget)> {
        let standing = self.markers.standing.take()?;
        for path in &standing.paths {
            if let Ok(provider) = self.provider(path) {
                remove_temporary(&*provider, path);
            }
        }
        Some((standing.marker, standing.target))
    }

    fn place_marker(
        &mut self,
        marker: FolderMarker,
        target: MarkedTarget,
    ) -> Result<(), DomainError> {
        let mut standing = Standing {
            marker,
            target,
            names: BTreeMap::new(),
            paths: Vec::new(),
            refused: None,
        };
        let placed = self.place_in_folders(&mut standing);
        self.markers.standing = Some(standing);
        if placed.is_err() {
            self.withdraw_marker();
        }
        placed
    }

    fn place_in_folders(&mut self, standing: &mut Standing) -> Result<(), DomainError> {
        // Grows while it is walked, by the folders below each one that refuses.
        let mut spots = VecDeque::from([Spot {
            folder: standing.target.folder.clone(),
            source: standing.target.merged_from.clone(),
            relative: Vec::new(),
        }]);
        while let Some(spot) = spots.pop_front() {
            self.check_cancelled()?;
            let Err(error) = self.put_marker(standing, &spot) else {
                continue;
            };
            let Some(source) = spot.source.as_ref().filter(|_| is_unwritable(&error)) else {
                return Err(error);
            };
            let below = self.folders_of_both(standing.target.operation_index, &spot, source)?;
            standing.refused.get_or_insert(error);
            spots.extend(below);
        }
        Ok(())
    }

    fn put_marker(&mut self, standing: &mut Standing, spot: &Spot) -> Result<(), DomainError> {
        let step_ref = StepRef::new(standing.target.operation_index, &spot.relative);
        let depth = spot.relative.len();
        // One name for all folders of one depth, so a folder of the source costs one lookup.
        let path = self.temporary_in(&step_ref, &spot.folder, standing.names.get(&depth));
        self.make_empty(&path)?;
        if let Some(name) = path.name() {
            standing.names.insert(depth, name.clone());
        }
        standing.paths.push(path);
        Ok(())
    }

    /// The folders `source` and the target folder of `spot` both have.
    fn folders_of_both(
        &self,
        operation_index: usize,
        spot: &Spot,
        source: &VfsPath,
    ) -> Result<Vec<Spot>, DomainError> {
        let listed = match self.list(source) {
            // What cannot be listed cannot be merged; the walk of the source reports it if it gets there.
            Err(error) if is_out_of_reach(&error) => return Ok(Vec::new()),
            listed => listed?,
        };
        let name_rules = self.provider(&spot.folder)?.capabilities().name_rules;
        let mut below = Vec::new();
        for child in listed {
            let name = child.path.name();
            let Some(name) = name.filter(|_| child.kind == EntryKind::Directory) else {
                continue;
            };
            let relative = [&*spot.relative, slice::from_ref(name)].concat();
            let step_ref = StepRef::new(operation_index, &relative);
            if self.ended_before(&step_ref).is_some() {
                continue;
            }
            let folder = match self.begun_before(&step_ref) {
                Some(begun) => begun.target.clone(),
                // The user may still be asked about a name the target refuses: this is the one it
                // would get.
                None => match &name_rules {
                    Some(rules) => spot.folder.child(&safe_name(name, rules)),
                    None => spot.folder.child(name),
                },
            };
            match self.stat(&folder) {
                Ok(existing) if existing.kind == EntryKind::Directory => below.push(Spot {
                    folder,
                    source: Some(child.path),
                    relative,
                }),
                Err(error) if !is_out_of_reach(&error) => return Err(error),
                _ => {}
            }
        }
        Ok(below)
    }
}

impl FolderMarkers {
    fn standing(&self, marker: FolderMarker) -> Option<&Standing> {
        let standing = self.standing.as_ref();
        standing.filter(|standing| standing.marker == marker)
    }

    /// Why no folder took the marker: then nothing can be written, and nothing is known either.
    pub(super) fn refusal(&self, marker: Option<FolderMarker>) -> Option<&DomainError> {
        let standing = self.standing(marker?)?;
        let refused = standing.refused.as_ref();
        refused.filter(|_| standing.paths.is_empty())
    }

    /// Whether `path` has the name of the marker, which is not an item of the source: it stands there
    /// when a folder is merged into the one above it.
    pub(super) fn is_marker(&self, path: &VfsPath) -> bool {
        self.standing.as_ref().is_some_and(|standing| {
            let mut names = standing.names.values();
            names.any(|name| path.name() == Some(name))
        })
    }
}

/// The folder takes no new item; one below it, maybe another mount, still may.
fn is_unwritable(error: &DomainError) -> bool {
    matches!(
        error.code,
        DomainErrorCode::PermissionDenied | DomainErrorCode::RootReadOnly
    )
}

fn is_out_of_reach(error: &DomainError) -> bool {
    matches!(
        error.code,
        DomainErrorCode::NotFound
            | DomainErrorCode::NotADirectory
            | DomainErrorCode::PermissionDenied
    )
}
