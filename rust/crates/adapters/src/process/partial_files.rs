//! Counterpart of `partialFilePlaces` and `removePartialFiles` in
//! `packages/adapters-node/src/process/orphan-cleanup.ts`.

use std::collections::HashSet;

use fdash_application::list_all_entries_blocking;
use fdash_application::ports::{BlockingRoots, ListOptions};
use fdash_domain::{
    DomainError, DomainErrorCode, EntryKind, Job, JobId, Operation, VfsPath, is_partial_file_for,
    numbered_name, safe_name,
};

/// Entries looked at per job while searching for partial files; a bound for huge target trees.
const MAX_VISITED: usize = 100_000;

/// A directory to search for partial files: only its own entries, or its whole tree (`deep`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PartialFilePlace {
    pub dir: VfsPath,
    pub deep: bool,
}

/// Where an interrupted job may have left `.fdash-partial-<jobId>-*` files (brief 7.4): next to each
/// target and anywhere below a copied or moved folder. Paths inside mounts are left out.
pub fn partial_file_places(job: &Job) -> Vec<PartialFilePlace> {
    let mut places = Vec::new();
    // Thousands of files usually go into one folder: it is searched once, not once per file.
    let mut parents = HashSet::new();
    for operation in job.plan.iter().flat_map(|plan| &plan.operations) {
        let (target, is_tree) = match operation {
            Operation::Copy { to, .. } | Operation::Move { to, .. } => (to, true),
            Operation::WriteFile { path, .. } => (path, false),
            _ => continue,
        };
        if target.mount().is_some() {
            continue;
        }
        if let Some(dir) = target.parent()
            && parents.insert(dir.clone())
        {
            places.push(PartialFilePlace { dir, deep: false });
        }
        if is_tree {
            let dir = target.clone();
            places.push(PartialFilePlace { dir, deep: true });
        }
    }
    places
}

/// What a removal of partial files did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RemovedPartials {
    pub removed: usize,
    /// False when a folder could not be read or a file not removed.
    pub complete: bool,
}

/// Removes the partial files of a job found in `places`; only names of this job are removed and links
/// are never followed. Runs in a cleanup worker, never in the server (P-8).
pub fn remove_partial_files(
    roots: &dyn BlockingRoots,
    job_id: &JobId,
    places: &[PartialFilePlace],
) -> RemovedPartials {
    let mut search = Search {
        roots,
        job_id,
        visited: 0,
        done: RemovedPartials {
            removed: 0,
            complete: true,
        },
    };
    for place in places {
        if place.deep {
            search.given_names(&place.dir);
        } else {
            search.visit(place.dir.clone(), false);
        }
    }
    search.done
}

struct Search<'a> {
    roots: &'a dyn BlockingRoots,
    job_id: &'a JobId,
    visited: usize,
    done: RemovedPartials,
}

impl Search<'_> {
    fn failed(&mut self, error: &DomainError) {
        // Gone, or the target was a file, which holds nothing.
        let nothing_there = matches!(
            error.code,
            DomainErrorCode::NotFound | DomainErrorCode::NotADirectory
        );
        self.done.complete &= nothing_there;
    }

    fn visit(&mut self, dir: VfsPath, deep: bool) {
        if dir.mount().is_some() {
            return;
        }
        let Ok(provider) = self.roots.provider(dir.root_id()) else {
            self.done.complete = false;
            return;
        };
        // Folders still to visit; a tree may be deeper than the stack.
        let mut folders = vec![dir];
        while let Some(dir) = folders.pop() {
            let options = ListOptions {
                child_counts: false,
                ..ListOptions::default()
            };
            let entries = match list_all_entries_blocking(&*provider, &dir, options) {
                Ok(entries) => entries,
                Err(error) => {
                    self.failed(&error);
                    continue;
                }
            };
            for entry in entries {
                self.visited += 1;
                if self.visited > MAX_VISITED {
                    self.done.complete = false;
                    return;
                }
                let is_folder = entry.kind == EntryKind::Directory;
                // A copied link is made under a partial name too; removing it never touches what it
                // points to.
                if !is_folder && is_partial_file_for(&entry.path, self.job_id) {
                    match provider.remove(&entry.path, false) {
                        Ok(()) => self.done.removed += 1,
                        Err(error) => self.failed(&error),
                    }
                } else if deep && is_folder {
                    folders.push(entry.path);
                }
            }
        }
    }

    /// Visits a target folder under every name it may have got: the asked one, a storable one, a
    /// numbered one.
    fn given_names(&mut self, asked: &VfsPath) {
        self.visit(asked.clone(), true);
        let (Some(name), Some(parent)) = (asked.name(), asked.parent()) else {
            return;
        };
        let Ok(provider) = self.roots.provider(asked.root_id()) else {
            return;
        };
        if asked.mount().is_some() {
            return;
        }
        let rules = provider.capabilities().name_rules;
        let stored = rules.map_or_else(|| name.clone(), |rules| safe_name(name, &rules));
        if stored != *name {
            self.visit(parent.child(&stored), true);
        }
        for number in 2.. {
            let numbered = parent.child(&numbered_name(&stored, number));
            if provider.stat(&numbered).is_err() {
                return;
            }
            self.visit(numbered, true);
        }
    }
}
