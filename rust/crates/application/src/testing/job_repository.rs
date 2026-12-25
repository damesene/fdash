//! Stored jobs in memory, with failures and delays on request.

use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::{
    DomainError, DomainErrorCode, IntendedStep, Job, JobId, JobStep, JobStepStatus,
    RecordedOutcome, RecordedStep, StepIntent, StepRef, ended_outcome,
};
use futures_util::future::BoxFuture;

use super::recording::lock;
use crate::plugins::ReportTable;
use crate::ports::{
    JobListFilter, JobLogEntry, JobOwner, JobRepository, LeftFiles, RecordedStepPage,
    RecordedStepPageRequest, RecordedStepSource,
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
    before_reading_steps: Hook,
    before_storing_logs: Hook,
    /// Whether copying the steps of a job to another one fails.
    pub refuses_copies: AtomicBool,
    /// Whether listing jobs fails.
    pub refuses_lists: AtomicBool,
}

#[derive(Debug, Default)]
struct Stored {
    job: Option<Job>,
    steps: BTreeMap<StepRef, Step>,
    logs: Vec<JobLogEntry>,
    report: Option<ReportTable>,
    is_unsearched: bool,
}

#[derive(Debug, Clone)]
enum Step {
    /// With what it was about to do, where that is kept.
    Ended(JobStep, Option<StepIntent>),
    Begun(IntendedStep),
}

impl Step {
    fn outcome(&self) -> Option<RecordedOutcome> {
        match self {
            Self::Begun(step) => Some(RecordedOutcome::Started {
                target: step.target.clone(),
                intent: step.intent.clone(),
            }),
            Self::Ended(step, begun) => ended_outcome(step, begun.as_ref()),
        }
    }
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

    pub fn logs_of(&self, id: &JobId) -> Vec<JobLogEntry> {
        self.look(id, |stored| stored.logs.clone())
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
        let is_wanted = |job: &&Job| {
            let owned = match &filter.owner {
                JobOwner::All => true,
                JobOwner::User(id) => job.owner_id == *id,
            };
            let statuses = filter.statuses.as_ref();
            owned && statuses.is_none_or(|statuses| statuses.contains(&job.status))
        };
        let jobs = lock(&self.jobs);
        let stored = jobs.values().filter_map(|stored| stored.job.as_ref());
        let mut found: Vec<Job> = stored.filter(is_wanted).cloned().collect();
        found.sort_by(|a, b| {
            let newest = b.created_at.cmp(&a.created_at);
            newest.then_with(|| b.id.as_str().cmp(a.id.as_str()))
        });
        found.truncate(filter.limit.unwrap_or(usize::MAX));
        Ok(found)
    }

    async fn save_steps(&self, job_id: &JobId, steps: &[JobStep]) -> Result<(), DomainError> {
        self.look(job_id, |stored| {
            for step in steps {
                let begun = match stored.steps.get(&step.step_ref) {
                    Some(Step::Begun(begun)) => Some(begun.intent.clone()),
                    _ => None,
                };
                // A failed step stays as it was begun.
                if step.status == JobStepStatus::Failed && begun.is_some() {
                    continue;
                }
                let ended = Step::Ended(step.clone(), begun);
                stored.steps.insert(step.step_ref.clone(), ended);
            }
        });
        Ok(())
    }

    async fn save_intents(
        &self,
        job_id: &JobId,
        steps: &[IntendedStep],
    ) -> Result<(), DomainError> {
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
        let steps = self.look(from, |stored| stored.steps.clone());
        let recorded = steps
            .into_iter()
            .filter(|(_, step)| step.outcome().is_some());
        self.look(to, |stored| stored.steps.extend(recorded));
        Ok(())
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

/// The page of `steps`, which are in the order of their refs.
fn page_of(steps: Vec<RecordedStep>, page: &RecordedStepPageRequest) -> RecordedStepPage {
    let after = page.after.as_ref();
    let is_asked = |step: &RecordedStep| {
        after.is_none_or(|after| step.step_ref > *after)
            && (!page.whole_operations || step.step_ref.is_whole_operation())
    };
    let mut steps: Vec<_> = steps.into_iter().filter(is_asked).collect();
    let more = steps.len() > page.limit;
    steps.truncate(page.limit);
    RecordedStepPage { steps, more }
}

/// Recorded steps for a worker in tests: pages of done steps with these refs, in keyset order.
pub fn recorded_steps_of(refs: impl IntoIterator<Item = StepRef>) -> Arc<dyn RecordedStepSource> {
    let mut refs: Vec<_> = refs.into_iter().collect();
    refs.sort();
    refs.dedup();
    let done = refs.into_iter().map(|step_ref| RecordedStep {
        step_ref,
        outcome: RecordedOutcome::DONE,
    });
    Arc::new(DoneSteps(done.collect()))
}

#[derive(Debug)]
struct DoneSteps(Vec<RecordedStep>);

#[async_trait]
impl RecordedStepSource for DoneSteps {
    async fn page(
        &self,
        request: RecordedStepPageRequest,
    ) -> Result<RecordedStepPage, DomainError> {
        Ok(page_of(self.0.clone(), &request))
    }
}
