//! Counterpart of `packages/application/src/use-cases/submit-plan.ts`.

use fdash_domain::{
    DomainError, DomainErrorCode, JobId, NewJob, PlanId, UserIdentity, create_plan_job,
};

use super::plan_checks::checked_plan;
use crate::JobView;
use crate::ports::AccessAction;

use_case! {
    /// Turns a pending plan into a queued job (brief 9). Idempotent by plan id (ADR-0017, G38): the
    /// job takes the plan's id, so submitting the same plan again returns the job created the first
    /// time, also after the pending plan is gone. Access, validation and paths are checked again,
    /// because rights and files may have changed since the preview.
    SubmitPlan
}

impl SubmitPlan {
    /// `excluded_operations`: indexes of operations the user left out in the preview.
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plan_id: &PlanId,
        excluded_operations: &[usize],
    ) -> Result<JobView, DomainError> {
        let deps = &self.deps;
        let action = AccessAction::Control;
        deps.check_plan(identity, action, plan_id).await?;
        let id = JobId::parse(plan_id.as_str())?;
        if let Ok(existing) = deps.jobs.get(&id).await
            && existing.owner_id == identity.id
        {
            return Ok(existing.into());
        }
        let stored = deps.plans.get(plan_id, &identity.id).await?;
        let operations = stored.plan.operations.len();
        if excluded_operations.iter().any(|index| *index >= operations) {
            let message = "An excluded operation index is out of range";
            return Err(DomainError::new(DomainErrorCode::ValidationError, message));
        }
        let excluded = excluded_operations.iter().copied().collect();
        let plan = checked_plan(deps, identity, stored.plan.without(&excluded)).await?;
        let new = NewJob {
            id,
            owner_id: identity.id.clone(),
            now: deps.clock.now(),
        };
        // The scheduler saves the job, or answers the one a concurrent submission of this plan saved.
        let submitted = deps
            .scheduler
            .submit(create_plan_job(new, plan, None))
            .await?;
        if submitted.owner_id != identity.id {
            let message = "The plan expired or does not exist";
            return Err(DomainError::new(DomainErrorCode::PlanExpired, message)
                .with_details([("planId", plan_id.as_str().into())]));
        }
        deps.plans.delete(plan_id, &identity.id).await;
        Ok(submitted.into())
    }
}
