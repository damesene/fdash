//! Counterpart of `fake-identity-provider.ts` and `fixed-access-policy.ts`.

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, UserId, UserIdentity};
use tokio::sync::Semaphore;

use super::Recording;
use crate::ports::{AccessAction, AccessPolicy, AccessResource, IdentityProvider, RequestMeta};

fn denied(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PermissionDenied, message)
}

/// Identifies the user from the `x-test-user` header. Lets tests act as two different users to prove
/// owner isolation. Follows the port's promises: the header value must be a valid `UserId` and must
/// appear once.
#[derive(Debug)]
pub struct FakeIdentityProvider {
    /// Who makes a request without the header; `None` rejects it.
    pub fallback: Option<UserIdentity>,
}

impl Default for FakeIdentityProvider {
    fn default() -> Self {
        let fallback = Some(UserIdentity::owner());
        Self { fallback }
    }
}

#[async_trait]
impl IdentityProvider for FakeIdentityProvider {
    async fn identify(&self, request: &RequestMeta) -> Result<UserIdentity, DomainError> {
        let mut values = request.values("x-test-user");
        let Some(name) = values.next() else {
            let fallback = self.fallback.clone();
            return fallback.ok_or_else(|| denied("No test user"));
        };
        if values.next().is_some() {
            return Err(denied("Ambiguous test user"));
        }
        let id = UserId::parse(name).map_err(|_| denied("Invalid test user"))?;
        let display_name = name.to_owned();
        Ok(UserIdentity { id, display_name })
    }
}

/// Knows the owner, but only once the test lets it answer: for what must wait until the caller is known.
#[derive(Debug)]
pub struct HeldIdentityProvider {
    asked: Semaphore,
    answers: Semaphore,
}

impl Default for HeldIdentityProvider {
    fn default() -> Self {
        let [asked, answers] = [Semaphore::new(0), Semaphore::new(0)];
        Self { asked, answers }
    }
}

impl HeldIdentityProvider {
    /// Waits until a caller is asked for.
    pub async fn asked(&self) {
        let asked = self.asked.acquire().await;
        asked.expect("it is never closed").forget();
    }

    /// Lets one request go on.
    pub fn answer(&self) {
        self.answers.add_permits(1);
    }
}

#[async_trait]
impl IdentityProvider for HeldIdentityProvider {
    async fn identify(&self, _: &RequestMeta) -> Result<UserIdentity, DomainError> {
        self.asked.add_permits(1);
        let answer = self.answers.acquire().await;
        answer.expect("it is never closed").forget();
        Ok(UserIdentity::owner())
    }
}

/// Records every check and answers with a fixed decision.
#[derive(Debug)]
pub struct FixedAccessPolicy {
    allows: bool,
    pub checks: Recording<(AccessAction, AccessResource)>,
}

impl FixedAccessPolicy {
    pub fn allow() -> Self {
        Self::new(true)
    }

    pub fn deny() -> Self {
        Self::new(false)
    }

    fn new(allows: bool) -> Self {
        let checks = Recording::default();
        Self { allows, checks }
    }
}

#[async_trait]
impl AccessPolicy for FixedAccessPolicy {
    async fn check(
        &self,
        _: &UserIdentity,
        action: AccessAction,
        resource: AccessResource,
    ) -> Result<(), DomainError> {
        self.checks.push((action, resource));
        self.allows
            .then_some(())
            .ok_or_else(|| denied("Not allowed"))
    }
}
