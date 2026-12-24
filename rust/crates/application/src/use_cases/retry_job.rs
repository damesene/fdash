//! Counterpart of `packages/application/src/use-cases/retry-job.ts`.

use std::collections::{BTreeSet, HashMap};

use fdash_domain::{
    BegunStep, DomainError, DomainErrorCode, Entry, JobId, NewJob, Operation, Plan, PlanId,
    RecordedOutcome, RecordedStep, StepRef, UserIdentity, VfsPath, build_retry_plan, carried_steps,
    check_retryable, create_plan_job,
};

use super::plan_checks::checked_plan;
use crate::JobView;
use crate::jobs::for_each_recorded_step;
use crate::ports::AccessAction;

/// What the failed run recorded.
struct Records {
    /// Indexes of the operations it finished.
    done: BTreeSet<usize>,
    /// The steps it began and did not end.
    begun: Vec<BegunStep>,
}

/// What is at a path.
enum Found {
    Item(Box<Entry>),
    Missing,
    Unknown,
}

use_case! {
    /// Retry of a failed job (owner decision 2026-12-21): a new job runs the failed job's plan again,
    /// checked like a submitted plan (rights, roots, plugins, paths may have changed, so a plugin plan
    /// whose inputs are gone fails here with the reason). The failed job stays in the history marked
    /// `retried_as`. Operations that removed their source and recorded a finished step are left out,
    /// and the conflict policy follows the domain's `retry_conflict_policy` (`Ask` and `Rename` become
    /// `Skip`), so items the failed run finished are not done again. What it began and did not end
    /// goes to the new job with its records, so a file it copied for a move and did not remove yet is
    /// finished with the same proof a resumed job needs, and not left in both places.
    ///
    /// Idempotent per failed job: a job retried already answers the job its retry created.
    RetryJob
}

impl RetryJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<JobView, DomainError> {
        let deps = &self.deps;
        let failed = deps.own_job(identity, id, AccessAction::Control).await?.job;
        if let Some(retry) = &failed.retried_as {
            let earlier = deps.own_job(identity, retry, AccessAction::Read).await;
            if earlier.is_ok() {
                return earlier;
            }
        }
        let plan = check_retryable(&failed)?;
        let Records { done, begun } = self.records_of(id, plan).await?;
        let retry_id = deps.ids.next();
        let built = build_retry_plan(plan, PlanId::parse(&retry_id)?, &done)?;
        let checked = checked_plan(deps, identity, built).await?;
        let new = NewJob {
            id: JobId::parse(&retry_id)?,
            owner_id: identity.id.clone(),
            now: deps.clock.now(),
        };
        // The retry shares its failed job's label, also when it leaves out items done already.
        let job = create_plan_job(new, checked, Some(failed.label.clone()));
        let carried = carried_steps(plan, &done, &begun);
        let retried = deps.scheduler.retry(id, job, &carried).await?;
        Ok(retried.into())
    }

    async fn records_of(&self, id: &JobId, plan: &Plan) -> Result<Records, DomainError> {
        // Only the step of a whole operation (`<index>:`) tells that all of it was done.
        let mut whole = HashMap::new();
        // At most a group of files and the folders around them, unlike the steps that ended.
        let mut begun = Vec::new();
        let visit = |step: RecordedStep| {
            if step.step_ref.as_str().ends_with(':') {
                whole.insert(step.step_ref.clone(), step.outcome.clone());
            }
            begun.extend(step.into_begun());
        };
        for_each_recorded_step(&*self.deps.jobs, id, visit).await?;
        let mut done = BTreeSet::new();
        for (index, operation) in plan.operations.iter().enumerate() {
            let recorded = whole.get(&StepRef::new(index, &[]));
            if operation.removes_source() && self.is_finished(operation, recorded).await {
                done.insert(index);
            }
        }
        Ok(Records { done, begun })
    }

    /// Whether the failed run finished an operation that must not run again, because it removed its
    /// source (move, rename, delete). That the run did it is shown by the operation's own recorded
    /// end, also when its source's path holds an item again: a later step put it there, and moving or
    /// deleting that one would lose it. When the worker ended before it could report the operation,
    /// what it recorded before the step and finds at the target shows it (`StepIntent::has_landed`). A
    /// source gone for another reason is not taken for done. A delete of a missing item has nothing
    /// left to do.
    async fn is_finished(&self, operation: &Operation, recorded: Option<&RecordedOutcome>) -> bool {
        if recorded == Some(&RecordedOutcome::Done) {
            return true;
        }
        let Some(source) = operation.sources().first() else {
            return false;
        };
        if matches!(operation, Operation::Delete { .. }) {
            return matches!(self.find(source).await, Found::Missing);
        }
        let Some(RecordedOutcome::Started { target, intent }) = recorded else {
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
