//! Counterpart of `packages/adapters-node/src/identity/allow-all-access-policy.ts`.

use async_trait::async_trait;
use fdash_application::ports::{AccessAction, AccessPolicy, AccessResource};
use fdash_domain::{DomainError, UserIdentity};

/// The v1 policy (A3): the single user may do everything. fdash runs behind a protecting reverse
/// proxy; per-user rights on roots replace this adapter later without touching use cases.
#[derive(Debug, Clone, Copy, Default)]
pub struct AllowAllAccessPolicy;

#[async_trait]
impl AccessPolicy for AllowAllAccessPolicy {
    async fn check(
        &self,
        _identity: &UserIdentity,
        _action: AccessAction,
        _resource: AccessResource,
    ) -> Result<(), DomainError> {
        Ok(())
    }
}
