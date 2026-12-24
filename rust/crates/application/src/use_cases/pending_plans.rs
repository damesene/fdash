//! Counterpart of `packages/application/src/use-cases/pending-plans.ts`.

use fdash_domain::{DomainError, PlanId, UserIdentity};

use super::not_ported::not_ported;
use crate::ports::StoredPlan;

use_case! {
    /// A pending plan of the user, for the preview (brief 9). Others' plans look expired.
    GetPlan
}

impl GetPlan {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &PlanId,
    ) -> Result<StoredPlan, DomainError> {
        not_ported("GetPlan", (&self.deps, identity, id)).await
    }
}

use_case! {
    /// Drops a pending plan the user decided not to run. Unknown ids are ignored.
    DiscardPlan
}

impl DiscardPlan {
    pub async fn execute(&self, identity: &UserIdentity, id: &PlanId) -> Result<(), DomainError> {
        not_ported("DiscardPlan", (&self.deps, identity, id)).await
    }
}
