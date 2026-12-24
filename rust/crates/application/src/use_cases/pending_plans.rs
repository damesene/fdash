//! Counterpart of `packages/application/src/use-cases/pending-plans.ts`.

use fdash_domain::{DomainError, PlanId, UserIdentity};

use super::UseCaseDeps;
use crate::ports::{AccessAction, AccessResource, StoredPlan};

impl UseCaseDeps {
    /// Asks the access policy for `action` on a pending plan, taken for the user's own: the store
    /// shows nobody else's.
    pub(super) async fn check_plan(
        &self,
        identity: &UserIdentity,
        action: AccessAction,
        id: &PlanId,
    ) -> Result<(), DomainError> {
        let resource = AccessResource::Plan {
            plan_id: id.clone(),
            owner_id: identity.id.clone(),
        };
        self.access.check(identity, action, resource).await
    }
}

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
        let deps = &self.deps;
        deps.check_plan(identity, AccessAction::Read, id).await?;
        deps.plans.get(id, &identity.id).await
    }
}

use_case! {
    /// Drops a pending plan the user decided not to run. Unknown ids are ignored.
    DiscardPlan
}

impl DiscardPlan {
    pub async fn execute(&self, identity: &UserIdentity, id: &PlanId) -> Result<(), DomainError> {
        let deps = &self.deps;
        deps.check_plan(identity, AccessAction::Control, id).await?;
        deps.plans.delete(id, &identity.id).await;
        Ok(())
    }
}
