//! Counterpart of `findWorkerOrphans` and `killProcessGroup` in
//! `packages/adapters-node/src/process/orphan-cleanup.ts`.

use std::collections::HashSet;
use std::ffi::OsString;
use std::fmt;

use async_trait::async_trait;
use fdash_domain::JobId;
use fdash_os::process::{RunningProcess, kill_process_group, running_processes};

use super::worker_pool::WORKER_JOB_ARG;

/// Workers that a previous run of the server left behind.
#[async_trait]
pub trait OrphanWorkers: fmt::Debug + Send + Sync {
    /// Kills the leftover workers of these jobs and answers their process ids.
    async fn kill_workers(&self, jobs: HashSet<JobId>) -> Vec<u32>;
}

/// Finds them in the system's list of processes.
#[derive(Debug, Clone)]
pub struct RunningOrphans {
    entry: OsString,
}

impl RunningOrphans {
    /// `entry` is what workers run, as it stands in their command line: the executable, or the script
    /// that Node runs.
    pub fn new(entry: impl Into<OsString>) -> Self {
        Self {
            entry: entry.into(),
        }
    }
}

#[async_trait]
impl OrphanWorkers for RunningOrphans {
    async fn kill_workers(&self, jobs: HashSet<JobId>) -> Vec<u32> {
        let entry = self.entry.clone();
        let killed = tokio::task::spawn_blocking(move || {
            // A system that does not tell its processes has no orphans we could name.
            let running = running_processes().unwrap_or_default();
            let orphans = running
                .into_iter()
                .filter(|process| is_worker_of(process, &entry, &jobs));
            orphans
                .filter(|orphan| kill_process_group(orphan).unwrap_or(false))
                .map(|orphan| orphan.pid)
                .collect()
        });
        killed.await.unwrap_or_default()
    }
}

/// A worker is recognised by its entry and its job marker together, never by its process id alone, so
/// an unrelated process that got the id of a former worker is never killed.
fn is_worker_of(process: &RunningProcess, entry: &OsString, jobs: &HashSet<JobId>) -> bool {
    let mut args = process.args.iter().filter_map(|arg| arg.to_str());
    let job = args.find_map(|arg| arg.strip_prefix(WORKER_JOB_ARG));
    process.args.contains(entry)
        && job
            .and_then(|job| JobId::parse(job).ok())
            .is_some_and(|job| jobs.contains(&job))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_worker_is_known_by_its_entry_and_its_job_together() {
        let is_orphan = |args: &[&str]| {
            let args = args.iter().map(OsString::from).collect();
            let process = RunningProcess { pid: 7, args };
            let jobs = [JobId::parse("j1").unwrap()].into_iter().collect();
            is_worker_of(&process, &"/app/worker.js".into(), &jobs)
        };
        assert!(is_orphan(&["node", "/app/worker.js", "--fdash-job=j1"]));
        assert!(is_orphan(&["/app/worker.js", "--fdash-job=j1"]));
        assert!(!is_orphan(&["node", "/app/worker.js", "--fdash-job=j2"]));
        assert!(!is_orphan(&["node", "/other.js", "--fdash-job=j1"]));
        assert!(!is_orphan(&["node", "/app/worker.js"]));
    }
}
