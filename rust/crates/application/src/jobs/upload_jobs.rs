//! Counterpart of `packages/application/src/jobs/upload-jobs.ts`: the upload jobs of the coordinator
//! (ADR-0029). Progress is kept in memory and published like a worker's; it is saved with the next
//! status.

use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobId, JobKind, JobStatus, UploadInterruption, UploadRun,
    UserId, upload_interrupted,
};
use fdash_json::{Json, from_integer};

use super::coordination::Coordination;
use super::job_rules::{job_error, refused, refused_in_status};
use crate::ports::{CancelSource, UploadFileOutcome, UploadFileTicket};

/// Progress of an upload is published at most this often (bytes arrive in many small chunks).
pub const UPLOAD_PROGRESS_INTERVAL_MS: i64 = 250;

/// A running upload: its job as it is now, its files, which comes next and the one being written.
pub(super) struct UploadEntry {
    pub(super) job: Job,
    run: UploadRun,
    /// The index of the next file to receive; every file before it was written.
    next: usize,
    /// Bytes of the files written so far.
    written: u64,
    /// How to stop the file being written, which is the next one.
    in_flight: Option<CancelSource>,
    /// When a file last began, made progress or ended, or the upload started (`Clock::elapsed`).
    last_activity: i64,
    last_published: i64,
}

impl UploadEntry {
    fn is_writing(&self, index: usize) -> bool {
        self.in_flight.is_some() && self.next == index
    }

    /// Begins file `index` at `now`.
    fn begin(
        &mut self,
        index: usize,
        abort: CancelSource,
        now: i64,
    ) -> Result<UploadFileTicket, DomainError> {
        let id = &self.job.id;
        if self.job.status != JobStatus::Running {
            return Err(refused("The upload is being cancelled", id));
        }
        if index < self.next {
            return Ok(UploadFileTicket::Received);
        }
        let file = self.run.files.get(index);
        let Some(file) = file.filter(|_| index == self.next && self.in_flight.is_none()) else {
            let message = "The files of an upload are sent one after another, in order";
            let more = [("index", number(index)), ("expected", number(self.next))];
            let code = DomainErrorCode::ValidationError;
            return Err(job_error(code, message, id, more));
        };
        let Some((name, folders)) = file.path.split_last() else {
            let code = DomainErrorCode::ValidationError;
            return Err(job_error(code, "The file has no name", id, []));
        };
        self.in_flight = Some(abort);
        self.last_activity = now;
        let target = self.run.target.clone();
        Ok(UploadFileTicket::Write {
            dir: folders.iter().fold(target, |dir, name| dir.child(name)),
            name: name.clone(),
            conflict_policy: self.run.conflict_policy,
            size: file.size,
        })
    }
}

fn number(index: usize) -> Json {
    Json::Number(from_integer(i64::try_from(index).unwrap_or(i64::MAX)))
}

impl Coordination {
    pub(super) async fn start_upload(&self, job: Job, run: UploadRun) -> Result<Job, DomainError> {
        match self.latest(&job.id).await {
            Err(error) if error.code == DomainErrorCode::NotFound => {}
            known => return known,
        }
        if job.kind != JobKind::Upload || job.status != JobStatus::Queued {
            let message = "Only a new queued upload job can start";
            return Err(refused(message, &job.id));
        }
        // A scheduled restart waits for running jobs; a new upload would only keep it waiting.
        if self.state().held {
            let message = "fdash restarts soon; upload after the restart";
            let code = DomainErrorCode::Conflict;
            return Err(job_error(code, message, &job.id, []));
        }
        let running = self.transition_and_save(&job, JobStatus::Running).await?;
        if run.files.is_empty() {
            return self
                .settle_upload(&running, JobStatus::Succeeded, None)
                .await;
        }
        let now = self.deps.clock.elapsed();
        let entry = UploadEntry {
            job: running.clone(),
            run,
            next: 0,
            written: 0,
            in_flight: None,
            last_activity: now,
            last_published: now,
        };
        self.state().uploads.insert(job.id, entry);
        Ok(running)
    }

    pub(super) async fn begin_file(
        &self,
        id: &JobId,
        owner_id: &UserId,
        index: usize,
        abort: CancelSource,
    ) -> Result<UploadFileTicket, DomainError> {
        let now = self.deps.clock.elapsed();
        let ticket = {
            let mut state = self.state();
            let entry = state.uploads.get_mut(id);
            let entry = entry.filter(|entry| entry.job.owner_id == *owner_id);
            entry.map(|entry| entry.begin(index, abort, now))
        };
        match ticket {
            Some(ticket) => ticket,
            None => self.begin_ended(id, owner_id, index).await,
        }
    }

    /// An upload this does not run: a file it received is answered again, any other is refused.
    async fn begin_ended(
        &self,
        id: &JobId,
        owner_id: &UserId,
        index: usize,
    ) -> Result<UploadFileTicket, DomainError> {
        let job = self.latest(id).await.ok();
        let is_theirs = |job: &Job| job.owner_id == *owner_id && job.kind == JobKind::Upload;
        let job = job.filter(is_theirs).ok_or_else(|| {
            let code = DomainErrorCode::NotFound;
            job_error(code, "Upload not found", id, [])
        })?;
        if u64::try_from(index).is_ok_and(|index| index < job.progress.items_done) {
            return Ok(UploadFileTicket::Received);
        }
        Err(refused_in_status("The upload ended", &job))
    }

    /// Outside of the turns: the bytes of a large file come faster than turns are worth.
    pub(super) fn file_progress(&self, id: &JobId, index: usize, bytes: u64) {
        let now = self.deps.clock.elapsed();
        let published = {
            let mut state = self.state();
            let entry = state.uploads.get_mut(id);
            let Some(entry) = entry.filter(|entry| entry.is_writing(index)) else {
                return;
            };
            entry.last_activity = now;
            entry.job.progress.bytes_done = entry.written + bytes;
            if now - entry.last_published < UPLOAD_PROGRESS_INTERVAL_MS {
                return;
            }
            entry.last_published = now;
            entry.job.clone()
        };
        self.publish_progress(&published);
    }

    pub(super) async fn end_file(
        &self,
        id: &JobId,
        index: usize,
        outcome: UploadFileOutcome,
    ) -> Result<Job, DomainError> {
        let now = self.deps.clock.elapsed();
        let (job, end) = {
            let mut state = self.state();
            let entry = state.uploads.get_mut(id);
            let entry = entry.filter(|entry| entry.is_writing(index));
            let entry =
                entry.ok_or_else(|| refused("This file of the upload is not being written", id))?;
            entry.in_flight = None;
            entry.last_activity = now;
            let end = match outcome {
                _ if entry.job.status == JobStatus::Cancelling => {
                    Some((JobStatus::Cancelled, None))
                }
                UploadFileOutcome::ClientGone => {
                    let error = upload_interrupted(UploadInterruption::ClientGone);
                    Some((JobStatus::Failed, Some(error)))
                }
                UploadFileOutcome::Failed(error) => Some((JobStatus::Failed, Some(error))),
                UploadFileOutcome::Written { bytes } => {
                    entry.next += 1;
                    entry.written += bytes;
                    entry.last_published = now;
                    entry.job.progress.bytes_done = entry.written;
                    entry.job.progress.items_done += 1;
                    let is_last = entry.next >= entry.run.files.len();
                    is_last.then_some((JobStatus::Succeeded, None))
                }
            };
            (entry.job.clone(), end)
        };
        if let Some((to, error)) = end {
            return self.end_upload(&job, to, error).await;
        }
        self.publish_progress(&job);
        Ok(job)
    }

    /// A file being written is aborted and the job ends cancelled when its writing stops (its temporary
    /// file is removed first); without one it ends at once.
    pub(super) async fn cancel_upload(&self, id: &JobId) -> Result<(), DomainError> {
        let job = self.latest(id).await?;
        if job.status == JobStatus::Cancelling {
            return Ok(());
        }
        let cancelling = self
            .transition_and_save(&job, JobStatus::Cancelling)
            .await?;
        {
            let mut state = self.state();
            if let Some(entry) = state.uploads.get_mut(id) {
                entry.job = cancelling.clone();
                if let Some(abort) = &entry.in_flight {
                    abort.cancel();
                    return Ok(());
                }
            }
        }
        let cancelled = JobStatus::Cancelled;
        self.end_upload(&cancelling, cancelled, None).await?;
        Ok(())
    }

    pub(super) async fn expire_uploads(&self, idle_before: i64) -> usize {
        let stalled: Vec<Job> = {
            let state = self.state();
            let entries = state.uploads.values();
            let is_stalled = |entry: &&UploadEntry| {
                entry.in_flight.is_none() && entry.last_activity < idle_before
            };
            let stalled = entries.filter(is_stalled);
            stalled.map(|entry| entry.job.clone()).collect()
        };
        for job in &stalled {
            let error = upload_interrupted(UploadInterruption::Stalled);
            // An upload that cannot end so is logged; it is gone from memory either way.
            drop(self.end_upload(job, JobStatus::Failed, Some(error)).await);
        }
        stalled.len()
    }

    async fn end_upload(
        &self,
        job: &Job,
        to: JobStatus,
        error: Option<DomainError>,
    ) -> Result<Job, DomainError> {
        self.state().uploads.remove(&job.id);
        self.settle_upload(job, to, error).await
    }

    async fn settle_upload(
        &self,
        job: &Job,
        to: JobStatus,
        error: Option<DomainError>,
    ) -> Result<Job, DomainError> {
        let ended = self.settle_and_remember(job, to, error).await;
        ended.ok_or_else(|| refused(format!("The upload cannot end as '{to}'"), &job.id))
    }
}
