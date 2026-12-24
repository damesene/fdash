//! Counterpart of `packages/application/src/use-cases/plan-checks.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, Plan, UserIdentity};

use super::UseCaseDeps;
use super::not_ported::not_ported;

/// A plan checked like a submitted one: access, validation with the roots and plugins, paths.
pub(crate) async fn checked_plan(
    deps: &UseCaseDeps,
    identity: &UserIdentity,
    plan: Plan,
) -> Result<Arc<Plan>, DomainError> {
    not_ported("checked_plan", (deps, identity, plan)).await
}
