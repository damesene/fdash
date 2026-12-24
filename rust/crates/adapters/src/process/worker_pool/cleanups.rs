//! Counterpart of the cleanups in `packages/adapters-node/src/process/fork-worker-pool.ts`: what a
//! cleanup worker removes, and which jobs wait for it.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard, PoisonError};

use fdash_domain::{Job, JobId, RootId, VfsPath};
use tokio::sync::watch;

use super::waiting_worker::Gate;
use crate::process::partial_files::{PartialFilePlace, partial_file_places};

/// What a cleanup worker removes for one job: partial files it searches for, and known ones.
#[derive(Debug, Clone)]
pub(super) struct CleanupWork {
    pub job_id: JobId,
    pub places: Vec<PartialFilePlace>,
    pub files: Vec<VfsPath>,
    /// No limit on the entries it looks at.
    pub unbounded: bool,
}

impl CleanupWork {
    /// The roots it looks into, in order; one may come more than once.
    pub(super) fn roots(&self) -> impl Iterator<Item = &RootId> {
        let places = self.places.iter().map(|place| &place.dir);
        places.chain(&self.files).map(VfsPath::root_id)
    }
}

/// The search for the partial files of `jobs`, without those that cannot have any.
pub(super) fn search_of(jobs: &[Job]) -> Vec<CleanupWork> {
    let work = jobs.iter().map(|job| CleanupWork {
        job_id: job.id.clone(),
        places: partial_file_places(job),
        files: Vec::new(),
        unbounded: false,
    });
    work.filter(|work| !work.places.is_empty()).collect()
}

/// The jobs that use the same reachable roots together, so a disk that hangs stops no other search.
/// Places in roots that cannot be reached are left out, and so is their job when it has no others.
pub(super) fn grouped_by_roots(
    work: Vec<CleanupWork>,
    is_reachable: impl Fn(&RootId) -> bool,
) -> Vec<Vec<CleanupWork>> {
    let mut groups: Vec<Vec<CleanupWork>> = Vec::new();
    let mut known: HashMap<Vec<String>, usize> = HashMap::new();
    for mut work in work {
        work.places
            .retain(|place| is_reachable(place.dir.root_id()));
        let mut roots: Vec<String> = work.roots().map(ToString::to_string).collect();
        roots.sort();
        roots.dedup();
        if roots.is_empty() {
            continue;
        }
        let index = *known.entry(roots).or_insert(groups.len());
        match groups.get_mut(index) {
            Some(group) => group.push(work),
            None => groups.push(vec![work]),
        }
    }
    groups
}

/// Until when the old partial files of each job are being removed (P-8).
#[derive(Debug, Default)]
pub(super) struct Cleanups(Mutex<HashMap<JobId, Vec<Gate>>>);

impl Cleanups {
    /// The running ones only.
    fn running(&self) -> MutexGuard<'_, HashMap<JobId, Vec<Gate>>> {
        let mut cleanups = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        cleanups.retain(|_, gates| {
            gates.retain(|gate| !gate.is_open());
            !gates.is_empty()
        });
        cleanups
    }

    /// The jobs start no worker before the sender is dropped: the cleanup removes files of the names
    /// they would use.
    pub(super) fn hold(&self, jobs: impl Iterator<Item = JobId>) -> watch::Sender<()> {
        let (running, gate) = watch::channel(());
        let gate = Gate::new(gate);
        let mut cleanups = self.running();
        for job in jobs.collect::<HashSet<_>>() {
            cleanups.entry(job).or_default().push(gate.clone());
        }
        running
    }

    /// The gates a job has to wait at.
    pub(super) fn gates_of(&self, job: &JobId) -> Vec<Gate> {
        self.running().get(job).cloned().unwrap_or_default()
    }

    pub(super) fn all_gates(&self) -> Vec<Gate> {
        self.running().values().flatten().cloned().collect()
    }
}
