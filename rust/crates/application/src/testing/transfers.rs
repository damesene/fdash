//! No counterpart: the Node tests use the uploads and downloads of a real `JobCoordinator`; here tests
//! that do not look at it need none.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_domain::{DomainError, DomainErrorCode, DownloadRun, Job, JobId, UploadRun, UserId};

use super::Recording;
use super::recording::lock;
use crate::ports::{
    CancelSource, DownloadFile, DownloadScheduler, JobRepository, UploadFileOutcome,
    UploadFileTicket, UploadScheduler, byte_source,
};

fn unknown(id: &JobId) -> DomainError {
    DomainError::new(DomainErrorCode::NotFound, "Job not found")
        .with_details([("jobId", id.as_str().into())])
}

/// Saves upload jobs in the given repository and says where their files go. It counts nothing and
/// never ends a job.
#[derive(Debug)]
pub struct FakeUploadScheduler {
    jobs: Arc<dyn JobRepository>,
    runs: Mutex<HashMap<JobId, UploadRun>>,
    pub ended: Recording<(JobId, usize, UploadFileOutcome)>,
}

impl FakeUploadScheduler {
    pub fn new(jobs: Arc<dyn JobRepository>) -> Self {
        Self {
            jobs,
            runs: Mutex::default(),
            ended: Recording::default(),
        }
    }
}

#[async_trait]
impl UploadScheduler for FakeUploadScheduler {
    async fn start_upload(&self, job: Job, run: UploadRun) -> Result<Job, DomainError> {
        self.jobs.save(&job).await?;
        lock(&self.runs).insert(job.id.clone(), run);
        Ok(job)
    }

    async fn begin_file(
        &self,
        id: &JobId,
        _: &UserId,
        index: usize,
        _: CancelSource,
    ) -> Result<UploadFileTicket, DomainError> {
        let runs = lock(&self.runs);
        let run = runs.get(id).ok_or_else(|| unknown(id))?;
        let file = run.files.get(index).ok_or_else(|| unknown(id))?;
        let (name, folders) = file.path.split_last().ok_or_else(|| unknown(id))?;
        let dir = folders
            .iter()
            .fold(run.target.clone(), |dir, folder| dir.child(folder));
        Ok(UploadFileTicket::Write {
            dir,
            name: name.clone(),
            conflict_policy: run.conflict_policy,
            size: file.size,
        })
    }

    fn file_progress(&self, _: &JobId, _: usize, _: u64) {}

    async fn end_file(
        &self,
        id: &JobId,
        index: usize,
        outcome: UploadFileOutcome,
    ) -> Result<Job, DomainError> {
        self.ended.push((id.clone(), index, outcome));
        self.jobs.get(id).await
    }

    async fn expire_stalled_uploads(&self, _: i64) -> Result<usize, DomainError> {
        Ok(0)
    }
}

/// Saves download jobs in the given repository; each file holds the text `packed`.
#[derive(Debug)]
pub struct FakeDownloadScheduler {
    jobs: Arc<dyn JobRepository>,
    runs: Mutex<HashMap<JobId, DownloadRun>>,
}

impl FakeDownloadScheduler {
    pub fn new(jobs: Arc<dyn JobRepository>) -> Self {
        let runs = Mutex::default();
        Self { jobs, runs }
    }
}

#[async_trait]
impl DownloadScheduler for FakeDownloadScheduler {
    async fn create_download(&self, job: Job, run: DownloadRun) -> Result<Job, DomainError> {
        self.jobs.save(&job).await?;
        lock(&self.runs).insert(job.id.clone(), run);
        Ok(job)
    }

    async fn claim_download(&self, id: &JobId, _: &UserId) -> Result<DownloadFile, DomainError> {
        let run = lock(&self.runs).remove(id).ok_or_else(|| unknown(id))?;
        Ok(DownloadFile {
            file_name: run.file_name,
            mime: run.mime,
            bytes: byte_source(Bytes::from_static(b"packed")),
        })
    }

    async fn expire_unclaimed_downloads(&self, _: i64) -> Result<usize, DomainError> {
        Ok(0)
    }

    fn planned(&self, job: Job) -> Job {
        job
    }
}
