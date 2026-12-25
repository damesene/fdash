//! A retry while it gets the steps of the failed job, and what becomes of one that a stop of the server cut
//! off.

use fdash_domain::{DomainError, Job, JobStatus};

use super::coordination::Coordination;
use crate::ports::error_field;

const PREPARED: &str = "The server stopped while this retry was prepared";

/// A retry as it is stored until it has every step of the failed job: one that cannot run.
pub(super) fn as_prepared(retry: Job) -> Job {
    Job {
        status: JobStatus::Interrupted,
        not_resumable: Some(PREPARED.to_owned()),
        ..retry
    }
}

impl Coordination {
    /// Ends the preparation of retries that a server stop cut off. The failed job is marked `retried_as`
    /// after every step was copied: with the mark the retry is queued, without it the retry is removed
    /// and the failed job can be retried again. Neither stays as a job nobody can resume.
    pub(super) async fn settle_prepared_retries(&self) -> Result<(), DomainError> {
        let mut prepared = self.stored(&[JobStatus::Interrupted]).await?;
        prepared.retain(|job| job.not_resumable.as_deref() == Some(PREPARED));
        if prepared.is_empty() {
            return Ok(());
        }
        let failed = self.stored(&[JobStatus::Failed]).await?;
        for job in prepared {
            let id = job.id.clone();
            let is_marked = failed
                .iter()
                .any(|job| job.retried_as.as_ref() == Some(&id));
            let settled = if is_marked {
                let retry = Job {
                    status: JobStatus::Queued,
                    not_resumable: None,
                    ..job
                };
                self.deps.jobs.save(&retry).await
            } else {
                self.deps.jobs.delete(&id).await
            };
            if let Err(error) = settled {
                let fields = [
                    ("jobId", id.as_str().into()),
                    ("error", error_field(&error)),
                ];
                let message = "Cannot end a retry's preparation";
                self.deps.logger.warn(message, fields);
            }
        }
        Ok(())
    }
}
