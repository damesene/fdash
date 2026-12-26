//! Stored jobs in memory, with failures and delays on request.

use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use async_trait::async_trait;
use fdash_domain::{
    DomainError, DomainErrorCode, IntendedStep, Job, JobFolder, JobId, JobStep, RecordedStep,
    StepIntent, StepRef,
};
use futures_util::future::BoxFuture;

use super::finished_jobs::{ended_page_tasks, list_finished};
use super::recorded_steps::{Step, change_folders, end_steps, page_of};
use super::recording::lock;
use crate::plugins::ReportTable;
use crate::ports::{
    EndedPageTask, FinishedJobFilter, JobListFilter, JobLogEntry, JobOwner, JobRepository,
    LeftFiles, RecordedStepPage, RecordedStepPageRequest,
};

type JobTest = fn(&Job) -> bool;

/// Something that happens once.
#[derive(Default)]
struct Hook(Mutex<Option<BoxFuture<'static, ()>>>);

impl fmt::Debug for Hook {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Hook")
    }
}

#[derive(Debug, Default)]
pub struct InMemoryJobRepository {
    jobs: Mutex<HashMap<JobId, Stored>>,
    /// They outlive their jobs, and steps may come before their job.
    left: Mutex<Vec<LeftFiles>>,
    /// Whether saving this job fails (a full disk, a locked database); none by default.
    refuses: Mutex<Option<JobTest>>,
    /// [`Self::refuses`] for deleting.
    refuses_deletes: Mutex<Option<JobTest>>,
    before_reading_steps: Hook,
    before_storing_logs: Hook,
    /// Whether copying the steps of a job to another one fails.
    pub refuses_copies: AtomicBool,
    /// Whether storing the steps a worker is about to begin fails.
    pub refuses_intents: AtomicBool,
    /// Whether listing jobs fails.
    pub refuses_lists: AtomicBool,
}

#[derive(Debug, Default)]
struct Stored {
    job: Option<Job>,
    steps: BTreeMap<StepRef, Step>,
    folders: Vec<JobFolder>,
    logs: Vec<JobLogEntry>,
    report: Option<ReportTable>,
    is_unsearched: bool,
}

fn no_job(id: &JobId, message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::NotFound, message)
        .with_details([("jobId", id.as_str().into())])
}

impl InMemoryJobRepository {
    /// From now on saving fails for the jobs `refuses` names.
    pub fn refuse_saves_of(&self, refuses: JobTest) {
        *lock(&self.refuses) = Some(refuses);
    }

    /// The next read of recorded steps waits for `work`: a request that comes in between.
    pub fn before_reading_steps(&self, work: BoxFuture<'static, ()>) {
        *lock(&self.before_reading_steps.0) = Some(work);
    }

    /// The next log lines wait for `work` before they are stored: a slow disk.
    pub fn before_storing_logs(&self, work: BoxFuture<'static, ()>) {
        *lock(&self.before_storing_logs.0) = Some(work);
    }

    pub fn save_again(&self) {
        *lock(&self.refuses) = None;
    }

    /// Steps of a job that were begun and did not end.
    pub fn intents_of(&self, id: &JobId) -> Vec<IntendedStep> {
        self.look(id, |stored| {
            let steps = stored.steps.values();
            let begun = steps.filter_map(|step| match step {
                Step::Begun(step) => Some(step.clone()),
                Step::Ended(..) => None,
            });
            begun.collect()
        })
    }

    /// What is kept of the ended steps of a job, with what each was about to do.
    pub fn ended_steps_of(&self, id: &JobId) -> Vec<(JobStep, Option<StepIntent>)> {
        self.look(id, |stored| {
            let steps = stored.steps.values();
            let ended = steps.filter_map(|step| match step {
                Step::Ended(step, intent) => Some((step.clone(), intent.clone())),
                Step::Begun(_) => None,
            });
            ended.collect()
        })
    }

    pub fn folders_of(&self, id: &JobId) -> Vec<JobFolder> {
        self.look(id, |stored| stored.folders.clone())
    }

    pub fn logs_of(&self, id: &JobId) -> Vec<JobLogEntry> {
        self.look(id, |stored| stored.logs.clone())
    }

    /// From now on deleting fails for the jobs `refuses` names.
    pub fn refuse_deletes_of(&self, refuses: JobTest) {
        *lock(&self.refuses_deletes) = Some(refuses);
    }

    fn jobs_that(&self, is_wanted: impl Fn(&Job) -> bool) -> Vec<Job> {
        let jobs = lock(&self.jobs);
        let stored = jobs.values().filter_map(|stored| stored.job.as_ref());
        stored.filter(|job| is_wanted(job)).cloned().collect()
    }

    fn look<T>(&self, id: &JobId, look: impl FnOnce(&mut Stored) -> T) -> T {
        look(lock(&self.jobs).entry(id.clone()).or_default())
    }
}

#[async_trait]
impl JobRepository for InMemoryJobRepository {
    async fn save(&self, job: &Job) -> Result<(), DomainError> {
        if lock(&self.refuses).is_some_and(|refuses| refuses(job)) {
            let message = "Simulated save failure";
            return Err(DomainError::new(DomainErrorCode::IoError, message));
        }
        self.look(&job.id, |stored| stored.job = Some(job.clone()));
        Ok(())
    }

    async fn get(&self, id: &JobId) -> Result<Job, DomainError> {
        self.look(id, |stored| stored.job.clone())
            .ok_or_else(|| no_job(id, "Job not found"))
    }

    async fn list(&self, filter: JobListFilter) -> Result<Vec<Job>, DomainError> {
        if self.refuses_lists.load(Ordering::SeqCst) {
            let message = "The database is closed";
            return Err(DomainError::new(DomainErrorCode::IoError, message));
        }
        let is_wanted = |job: &Job| {
            let owned = match &filter.owner {
                JobOwner::All => true,
                JobOwner::User(id) => job.owner_id == *id,
            };
            let statuses = filter.statuses.as_ref();
            owned && statuses.is_none_or(|statuses| statuses.contains(&job.status))
        };
        let mut found = self.jobs_that(is_wanted);
        found.sort_by(|a, b| {
            let newest = b.created_at.cmp(&a.created_at);
            newest.then_with(|| b.id.as_str().cmp(a.id.as_str()))
        });
        found.truncate(filter.limit.unwrap_or(usize::MAX));
        Ok(found)
    }

    async fn list_finished(&self, filter: FinishedJobFilter) -> Result<Vec<Job>, DomainError> {
        Ok(list_finished(self.jobs_that(|_| true), &filter))
    }

    async fn ended_page_tasks(
        &self,
        finished_before: i64,
    ) -> Result<Vec<EndedPageTask>, DomainError> {
        Ok(ended_page_tasks(self.jobs_that(|_| true), finished_before))
    }

    async fn save_steps(&self, job_id: &JobId, steps: &[JobStep]) -> Result<(), DomainError> {
        self.look(job_id, |stored| end_steps(&mut stored.steps, steps));
        Ok(())
    }

    async fn save_folders(&self, job_id: &JobId, folders: &[JobFolder]) -> Result<(), DomainError> {
        self.look(job_id, |stored| {
            change_folders(&mut stored.folders, folders);
        });
        Ok(())
    }

    async fn save_intents(
        &self,
        job_id: &JobId,
        steps: &[IntendedStep],
    ) -> Result<(), DomainError> {
        if self.refuses_intents.load(Ordering::SeqCst) {
            let message = "The disk is full";
            return Err(DomainError::new(DomainErrorCode::IoError, message));
        }
        self.look(job_id, |stored| {
            let begun = steps.iter().cloned();
            stored
                .steps
                .extend(begun.map(|step| (step.step_ref.clone(), Step::Begun(step))));
        });
        Ok(())
    }

    async fn recorded_steps(
        &self,
        job_id: &JobId,
        page: RecordedStepPageRequest,
    ) -> Result<RecordedStepPage, DomainError> {
        let work = lock(&self.before_reading_steps.0).take();
        if let Some(work) = work {
            work.await;
        }
        let recorded = self.look(job_id, |stored| {
            let steps = stored.steps.iter();
            let recorded = steps.filter_map(|(step_ref, step)| {
                let step_ref = step_ref.clone();
                let outcome = step.outcome()?;
                Some(RecordedStep { step_ref, outcome })
            });
            recorded.collect::<Vec<_>>()
        });
        Ok(page_of(recorded, &page))
    }

    async fn copy_recorded_steps(&self, from: &JobId, to: &JobId) -> Result<(), DomainError> {
        if self.refuses_copies.load(Ordering::SeqCst) {
            let message = "The disk is full";
            return Err(DomainError::new(DomainErrorCode::IoError, message));
        }
        let (steps, folders) = self.look(from, |stored| {
            let Stored { steps, folders, .. } = stored;
            (steps.clone(), folders.clone())
        });
        let recorded = steps
            .into_iter()
            .filter(|(_, step)| step.outcome().is_some());
        self.look(to, |stored| stored.steps.extend(recorded));
        self.save_folders(to, &folders).await
    }

    async fn append_logs(
        &self,
        job_id: &JobId,
        entries: &[JobLogEntry],
    ) -> Result<(), DomainError> {
        let work = lock(&self.before_storing_logs.0).take();
        if let Some(work) = work {
            work.await;
        }
        self.look(job_id, |stored| stored.logs.extend_from_slice(entries));
        Ok(())
    }

    async fn save_report(&self, job_id: &JobId, report: &ReportTable) -> Result<(), DomainError> {
        self.look(job_id, |stored| stored.report = Some(report.clone()));
        Ok(())
    }

    async fn report(&self, job_id: &JobId) -> Result<ReportTable, DomainError> {
        self.look(job_id, |stored| stored.report.clone())
            .ok_or_else(|| no_job(job_id, "The job has no report"))
    }

    async fn save_left_files(&self, left: &LeftFiles) -> Result<(), DomainError> {
        let mut stored = lock(&self.left);
        stored.retain(|known| known.job_id != left.job_id);
        stored.push(left.clone());
        Ok(())
    }

    async fn left_files(&self) -> Result<Vec<LeftFiles>, DomainError> {
        Ok(lock(&self.left).clone())
    }

    async fn forget_left_files(&self, job_ids: &[JobId]) -> Result<(), DomainError> {
        lock(&self.left).retain(|left| !job_ids.contains(&left.job_id));
        Ok(())
    }

    async fn mark_unsearched(&self, job_ids: &[JobId]) -> Result<(), DomainError> {
        let mut jobs = lock(&self.jobs);
        for id in job_ids {
            if let Some(stored) = jobs.get_mut(id) {
                stored.is_unsearched = stored.job.is_some();
            }
        }
        Ok(())
    }

    async fn unsearched_jobs(&self) -> Result<Vec<JobId>, DomainError> {
        let jobs = lock(&self.jobs);
        let marked = jobs.iter().filter(|(_, stored)| stored.is_unsearched);
        Ok(marked.map(|(id, _)| id.clone()).collect())
    }

    async fn clear_unsearched(&self, job_ids: &[JobId]) -> Result<(), DomainError> {
        let mut jobs = lock(&self.jobs);
        for id in job_ids {
            if let Some(stored) = jobs.get_mut(id) {
                stored.is_unsearched = false;
            }
        }
        Ok(())
    }

    async fn delete(&self, id: &JobId) -> Result<(), DomainError> {
        let refuses = *lock(&self.refuses_deletes);
        let stored = self.look(id, |stored| stored.job.clone());
        if stored.is_some_and(|job| refuses.is_some_and(|refuses| refuses(&job))) {
            let message = "Simulated delete failure";
            return Err(DomainError::new(DomainErrorCode::IoError, message));
        }
        let removed = lock(&self.jobs).remove(id);
        let had_job = removed.is_some_and(|stored| stored.job.is_some());
        had_job
            .then_some(())
            .ok_or_else(|| no_job(id, "Job not found"))
    }

    async fn prune(&self, finished_before: i64) -> Result<usize, DomainError> {
        let mut jobs = lock(&self.jobs);
        let before = jobs.len();
        jobs.retain(|_, stored| {
            let job = stored.job.as_ref();
            !job.is_some_and(|job| {
                let finished = job.finished_at;
                job.status.is_terminal() && finished.is_some_and(|at| at < finished_before)
            })
        });
        Ok(before - jobs.len())
    }
}
