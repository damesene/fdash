//! Runs what is left of a failed job as a new job.

use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, Entry, Job, JobId, NewJob, Operation, Plan, PlanId,
    RecordedOutcome, StepRef, UserIdentity, VfsPath, build_retry_plan, check_retryable,
    create_plan_job, remaining_plan,
};

use super::plan_checks::checked_plan;
use crate::JobView;
use crate::jobs::for_each_recorded_operation;
use crate::ports::AccessAction;

/// What is at a path.
enum Found {
    Item(Box<Entry>),
    Missing,
    Unknown,
}

use_case! {
    /// Retry of a failed job (owner decision 2026-12-21): a new job runs the failed job's plan again,
    /// what is left of it checked like a submitted plan (rights, roots, plugins, paths may have changed,
    /// so a plugin plan whose inputs are gone fails here with the reason). The failed job stays in the
    /// history marked `retried_as`. The new job gets every step the failed one recorded and goes on
    /// after them as a resumed job does: nothing that ended is done again, and what was begun is
    /// finished only with the same proof. It keeps the conflict policy of the
    /// failed job.
    ///
    /// Idempotent per failed job: a job retried already, also by a request at the same moment, answers
    /// the job its retry created.
    RetryJob
}

impl RetryJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<JobView, DomainError> {
        let control = AccessAction::Control;
        let failed = self.deps.own_job(identity, id, control).await?.job;
        if let Some(earlier) = self.earlier_retry(identity, id).await {
            return Ok(earlier);
        }
        match self.retry(identity, &failed).await {
            Ok(retried) => Ok(retried),
            // A request at the same moment may have been first, and its job may have moved the files
            // already.
            Err(error) => self.earlier_retry(identity, id).await.ok_or(error),
        }
    }

    async fn retry(&self, identity: &UserIdentity, failed: &Job) -> Result<JobView, DomainError> {
        let deps = &self.deps;
        let plan = check_retryable(failed)?;
        self.check_disks(failed).await?;
        let ended = self.ended_operations(&failed.id, plan).await?;
        let retry_id = deps.ids.next();
        let whole = build_retry_plan(plan, PlanId::parse(&retry_id)?);
        checked_plan(deps, identity, remaining_plan(&whole, &ended)?).await?;
        let new = NewJob {
            id: JobId::parse(&retry_id)?,
            owner_id: identity.id.clone(),
            now: deps.clock.now(),
        };
        let job = Job {
            attempt: failed.attempt + 1,
            disks: failed.disks.clone(),
            undoes: failed.undoes.clone(),
            keeps_marks: failed.keeps_marks,
            ..create_plan_job(new, Arc::new(whole), Some(failed.label.clone()))
        };
        Ok(deps.scheduler.retry(&failed.id, job).await?.into())
    }

    /// With another disk in a drive, what is left to do would be judged by the wrong files.
    async fn check_disks(&self, failed: &Job) -> Result<(), DomainError> {
        for (id, disk) in &failed.disks {
            let now = self.deps.roots.disk(id).await;
            if now.is_some_and(|now| now != *disk) {
                let message = format!("Another disk is connected as /{id} now");
                return Err(DomainError::new(DomainErrorCode::IoError, message)
                    .with_details([("reason", "otherDisk".into())]));
            }
        }
        Ok(())
    }

    /// The job an earlier retry of `id` created, unless there is none (any more).
    async fn earlier_retry(&self, identity: &UserIdentity, id: &JobId) -> Option<JobView> {
        let control = AccessAction::Control;
        let failed = self.deps.own_job(identity, id, control).await.ok()?.job;
        let retry = failed.retried_as?;
        let earlier = self.deps.own_job(identity, &retry, AccessAction::Read);
        earlier.await.ok()
    }

    /// Indexes of operations with nothing left to do: they ended, or left their source gone in a way that
    /// shows they did it. Their sources need no check; the retry's worker judges the steps again itself.
    async fn ended_operations(
        &self,
        id: &JobId,
        plan: &Plan,
    ) -> Result<BTreeSet<usize>, DomainError> {
        // Only the step of a whole operation tells that all of it was done.
        let mut recorded = HashMap::new();
        for_each_recorded_operation(&*self.deps.jobs, id, |step| {
            recorded.insert(step.step_ref, step.outcome);
        })
        .await?;
        let mut ended = BTreeSet::new();
        for (index, operation) in plan.operations.iter().enumerate() {
            let has_ended = match recorded.get(&StepRef::new(index, &[])) {
                Some(RecordedOutcome::Done { .. } | RecordedOutcome::Skipped) => true,
                outcome => self.left_nothing(operation, outcome).await,
            };
            if has_ended {
                ended.insert(index);
            }
        }
        Ok(ended)
    }

    /// Whether an operation that removes its source did it without its worker reporting it: what it
    /// recorded before the step is found at the target (`StepIntent::has_landed`). A source gone for
    /// another reason shows nothing. A delete of a missing item has nothing left to do.
    async fn left_nothing(&self, operation: &Operation, outcome: Option<&RecordedOutcome>) -> bool {
        let source = match operation {
            Operation::Delete { path } => {
                return matches!(self.find(path).await, Found::Missing);
            }
            Operation::Move { from, .. } => from,
            Operation::Rename { path, .. } => path,
            _ => return false,
        };
        let Some(RecordedOutcome::Started { target, intent }) = outcome else {
            return false;
        };
        let source = match self.find(source).await {
            Found::Item(entry) => Some(entry),
            Found::Missing => None,
            Found::Unknown => return false,
        };
        let Found::Item(target) = self.find(target).await else {
            return false;
        };
        match source.as_deref() {
            None => intent.has_landed(Some(&target), None),
            // Something is at the source's path: only the moved item's own identity shows the move.
            source => intent.was_renamed(&target, source),
        }
    }

    async fn find(&self, path: &VfsPath) -> Found {
        let Ok(provider) = self.deps.resolver.provider(path).await else {
            return Found::Unknown;
        };
        match provider.stat(path).await {
            Ok(entry) => Found::Item(Box::new(entry)),
            Err(error) if error.code == DomainErrorCode::NotFound => Found::Missing,
            Err(_) => Found::Unknown,
        }
    }
}
