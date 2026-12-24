//! Counterpart of `packages/application/src/use-cases/submit-plan.ts`.

use fdash_domain::{DomainError, PlanId, UserIdentity};

use super::not_ported::not_ported;
use crate::JobView;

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
        let inputs = (&self.deps, identity, plan_id, excluded_operations);
        not_ported("SubmitPlan", inputs).await
    }
}
