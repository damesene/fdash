//! Counterpart of `packages/adapters-node/src/process/leftover-workers.ts`.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use fdash_application::ports::Logger;
use fdash_domain::JobId;
use tokio::time::sleep;

use crate::process::orphan_workers::OrphanWorkers;

/// How long until the workers that do not end are looked for again.
const RETRY: Duration = Duration::from_secs(1);

/// The workers a previous run of the server left behind (brief 7.4). Startup kills them without waiting.
/// One that hangs in the kernel (a disk that does not answer) stays there although it was killed, so its
/// job, when it is resumed, waits until the worker is really gone: two workers must never work on one job.
#[derive(Debug)]
pub(super) struct LeftoverWorkers {
    orphans: Option<Arc<dyn OrphanWorkers>>,
    logger: Arc<dyn Logger>,
    /// Jobs that may still have a worker: those looked at when any was found.
    jobs: Mutex<HashSet<JobId>>,
}

impl LeftoverWorkers {
    pub(super) fn new(orphans: Option<Arc<dyn OrphanWorkers>>, logger: Arc<dyn Logger>) -> Self {
        Self {
            orphans,
            logger,
            jobs: Mutex::default(),
        }
    }

    fn jobs(&self) -> MutexGuard<'_, HashSet<JobId>> {
        self.jobs.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn kill_all(&self, jobs: HashSet<JobId>) -> Vec<u32> {
        match &self.orphans {
            Some(orphans) => orphans.kill_workers(jobs).await,
            None => Vec::new(),
        }
    }

    /// Kills the leftover workers of these jobs.
    pub(super) async fn kill(&self, jobs: HashSet<JobId>) {
        let killed = self.kill_all(jobs.clone()).await;
        for pid in &killed {
            let message = "Killed a worker left over from a previous run";
            self.logger.warn(message, [("pid", (*pid).into())]);
        }
        if !killed.is_empty() {
            self.jobs().extend(jobs);
        }
    }

    /// Looks once more, after the cleanup of the start: by then a killed worker is normally gone, and a
    /// job resumed later starts without a look of its own.
    pub(super) async fn look_again(&self) {
        let jobs = self.jobs().clone();
        if !jobs.is_empty() && self.kill_all(jobs.clone()).await.is_empty() {
            self.jobs().retain(|job| !jobs.contains(job));
        }
    }

    pub(super) fn may_have(&self, job: &JobId) -> bool {
        self.jobs().contains(job)
    }

    /// Returns when no worker of a previous run is left for the job.
    pub(super) async fn gone(&self, job: &JobId) {
        let mut told = false;
        while self.may_have(job) {
            if self.kill_all([job.clone()].into()).await.is_empty() {
                self.jobs().remove(job);
                return;
            }
            if !std::mem::replace(&mut told, true) {
                let message = "A job waits for its worker from a previous run, which does not end";
                let fields = [("jobId", job.as_str().into())];
                self.logger.warn(message, fields);
            }
            sleep(RETRY).await;
        }
    }
}
