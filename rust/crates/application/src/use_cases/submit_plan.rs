//! Turns a pending plan into a queued job.

use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobId, NewJob, PlanChoices, PlanId, UserIdentity,
    create_plan_job,
};

use super::plan_checks::checked_plan;
use crate::JobView;
use crate::ports::AccessAction;

/// The job of a plan that was submitted before, unless something else would run than the user chose now.
fn chosen_alike(job: Job, choices: &PlanChoices) -> Result<JobView, DomainError> {
    if job.choices.is_same_as(choices) {
        return Ok(job.into());
    }
    let message = "The plan was started already, with other operations";
    Err(DomainError::new(DomainErrorCode::Conflict, message)
        .with_details([("reason", "startedOtherwise".into())]))
}

use_case! {
    /// Turns a pending plan into a queued job (brief 9). Idempotent by plan id (ADR-0017, G38): the
    /// job takes the plan's id, so submitting the same plan again returns the job created the first
    /// time, also after the pending plan is gone; with other choices it is refused. Access, validation and paths are checked again,
    /// because rights and files may have changed since the preview.
    SubmitPlan
}

impl SubmitPlan {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plan_id: &PlanId,
        choices: &PlanChoices,
    ) -> Result<JobView, DomainError> {
        let deps = &self.deps;
        let action = AccessAction::Control;
        deps.check_plan(identity, action, plan_id).await?;
        let id = JobId::parse(plan_id.as_str())?;
        if let Ok(existing) = deps.jobs.get(&id).await
            && existing.owner_id == identity.id
        {
            return chosen_alike(existing, choices);
        }
        let stored = deps.plans.get(plan_id, &identity.id).await?;
        let operations = stored.plan.operations.len();
        let mut chosen = choices.excluded.iter().chain(&choices.separate_links);
        if chosen.any(|index| *index >= operations) {
            let message = "An index of an operation is out of range";
            return Err(DomainError::new(DomainErrorCode::ValidationError, message));
        }
        let plan = stored.plan.separating_links(&choices.separate_links);
        let plan = checked_plan(deps, identity, plan.without(&choices.excluded)).await?;
        let new = NewJob {
            id,
            owner_id: identity.id.clone(),
            now: deps.clock.now(),
        };
        // The scheduler saves the job, or answers the one a concurrent submission of this plan saved.
        let submitted = deps
            .scheduler
            .submit(Job {
                choices: choices.clone(),
                ..create_plan_job(new, plan, None)
            })
            .await?;
        if submitted.owner_id != identity.id {
            let message = "The plan expired or does not exist";
            return Err(DomainError::new(DomainErrorCode::PlanExpired, message)
                .with_details([("planId", plan_id.as_str().into())]));
        }
        deps.plans.delete(plan_id, &identity.id).await;
        chosen_alike(submitted, choices)
    }
}
