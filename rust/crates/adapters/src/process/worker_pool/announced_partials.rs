//! The temporary files a worker has announced, and their removal when it ends.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use fdash_application::ports::{Logger, RootRegistry};
use fdash_contracts::VfsPathDto;
use fdash_core_api::wire::from_path_dto;
use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobId, RootKey, StepRef, VfsPath, is_partial_file_for,
};
use tokio::time::{sleep, timeout};

/// How long the end of a job waits for the removal; a working disk needs a fraction of it.
const REMOVAL_LIMIT: Duration = Duration::from_secs(10);

/// Pauses before the next tries to remove a file. On Windows another program (a virus scanner, a
/// search index) may hold one for a moment, and nobody would remove it before the next start.
const RETRY_DELAYS: [Duration; 5] = [
    Duration::from_millis(50),
    Duration::from_millis(100),
    Duration::from_millis(200),
    Duration::from_millis(400),
    Duration::from_millis(800),
];

/// Partial files a job's worker announced by `stepStarted` whose step has not been reported done
/// or skipped, by step ref (brief 7.3, 7.4). Steps are reported in batches, usually after later steps started, so a
/// batch clears only the partial files of its own steps (P-1). Bounded by the worker's batch size plus
/// the running step and the folders an operation tried to mark. Only a partial file of this job in a
/// root the plan writes to is ever accepted, so a worker can never make the supervisor delete anything
/// else.
#[derive(Debug)]
pub(super) struct AnnouncedPartials {
    job_id: JobId,
    /// The trees the plan writes to.
    writes: HashSet<RootKey>,
    /// Shared with the removal, which may go on after nobody waits for it any more.
    files: Arc<Files>,
}

#[derive(Debug, Default)]
struct Files(Mutex<Vec<(StepRef, VfsPath)>>);

impl Files {
    fn lock(&self) -> MutexGuard<'_, Vec<(StepRef, VfsPath)>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn remove(&self, step: &StepRef) {
        self.lock().retain(|(announced, _)| announced != step);
    }
}

impl AnnouncedPartials {
    pub(super) fn new(job: &Job) -> Self {
        let operations = job.plan.iter().flat_map(|plan| &plan.operations);
        let writes = operations.flat_map(|operation| {
            let targets = operation.targets();
            targets
                .iter()
                .map(|target| target.root_key().clone())
                .collect::<Vec<_>>()
        });
        Self {
            job_id: job.id.clone(),
            writes: writes.collect(),
            files: Arc::default(),
        }
    }

    /// Records the partial file of a step; `PROTOCOL_ERROR` when the worker may not write it.
    pub(super) fn announce(&self, step: StepRef, file: &VfsPathDto) -> Result<(), DomainError> {
        let file = from_path_dto(file)?;
        let allowed = is_partial_file_for(&file, &self.job_id)
            && file.mount().is_none()
            && self.writes.contains(file.root_key());
        if !allowed {
            let message = "The worker announced a partial file it may not write";
            return Err(DomainError::new(DomainErrorCode::ProtocolError, message));
        }
        self.files.remove(&step);
        self.files.lock().push((step, file));
        Ok(())
    }

    /// A finished step leaves no partial file behind.
    pub(super) fn done(&self, step: &StepRef) {
        self.files.remove(step);
    }

    /// Removes every partial file still recorded (the running step's, those of failed steps, and those
    /// of steps finished but still waiting in the worker's batch, already renamed: `NOT_FOUND`) after
    /// the worker ended. A worker that ended by itself removed its own, unless another program held one.
    /// A disk that hangs, often why the worker was killed, does not answer this either: after a while
    /// the job ends without it, so the user can retry it. A file that is only held for a moment is tried
    /// again. Answers the files that may still be there: the removal goes on when the disk is back, but
    /// this process may be gone by then.
    pub(super) async fn remove_all(
        self,
        roots: &Arc<dyn RootRegistry>,
        logger: &Arc<dyn Logger>,
    ) -> Vec<VfsPath> {
        if self.files.lock().is_empty() {
            return Vec::new();
        }
        let removal = remove_files(
            Arc::clone(&self.files),
            Arc::clone(roots),
            Arc::clone(logger),
            self.job_id.clone(),
        );
        if timeout(REMOVAL_LIMIT, tokio::spawn(removal)).await.is_err() {
            logger.warn(
                "The disk does not answer; partial files of a killed worker may stay for now",
                [("jobId", self.job_id.as_str().into())],
            );
        }
        let left = self.files.lock();
        left.iter().map(|(_, file)| file.clone()).collect()
    }
}

async fn remove_files(
    files: Arc<Files>,
    roots: Arc<dyn RootRegistry>,
    logger: Arc<dyn Logger>,
    job_id: JobId,
) {
    let mut codes = remove_once(&files, &roots).await;
    for delay in RETRY_DELAYS {
        if codes.is_empty() {
            return;
        }
        sleep(delay).await;
        codes = remove_once(&files, &roots).await;
    }
    for code in codes {
        logger.warn(
            "Cannot remove the partial file of a killed worker",
            [
                ("jobId", job_id.as_str().into()),
                ("code", code.as_str().into()),
            ],
        );
    }
}

/// Tries each file once; answers why the others stay.
async fn remove_once(files: &Files, roots: &Arc<dyn RootRegistry>) -> Vec<DomainErrorCode> {
    let recorded = files.lock().clone();
    let mut codes = Vec::new();
    for (step, file) in recorded {
        let removed = match roots.provider(file.root_id()) {
            Ok(provider) => provider.remove(&file, false).await,
            Err(error) => Err(error),
        };
        match removed {
            Err(error) if error.code != DomainErrorCode::NotFound => codes.push(error.code),
            _ => files.remove(&step),
        }
    }
    codes
}
