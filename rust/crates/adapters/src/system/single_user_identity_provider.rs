//! Counterpart of `packages/adapters-node/src/identity/single-user-identity-provider.ts`.

use async_trait::async_trait;
use fdash_application::ports::{IdentityProvider, RequestMeta};
use fdash_domain::{DomainError, UserIdentity};

/// v1 identity: every request is the built-in user `owner`. fdash has no authentication of its own
/// and reads no identity headers; it must run behind a protecting reverse proxy.
#[derive(Debug, Clone, Copy, Default)]
pub struct SingleUserIdentityProvider;

#[async_trait]
impl IdentityProvider for SingleUserIdentityProvider {
    async fn identify(&self, _request: &RequestMeta) -> Result<UserIdentity, DomainError> {
        Ok(UserIdentity::owner())
    }
}
