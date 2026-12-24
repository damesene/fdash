//! Counterpart of `packages/application/src/ports/identity-provider.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, UserIdentity};

/// What the transport knows about a request, without framework types. A desktop transport may pass
/// no headers at all.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RequestMeta {
    /// Header names in lower case. Every value is kept, so a provider can reject a request that
    /// carries an identity header twice.
    pub headers: Vec<(String, String)>,
    pub remote_address: Option<String>,
}

impl RequestMeta {
    /// Every value of the header `name` (lower case), in the order they came.
    pub fn values<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a str> {
        let named = self
            .headers
            .iter()
            .filter(move |(header, _)| header == name);
        named.map(|(_, value)| value.as_str())
    }
}

/// Resolves who performs a request. v1 always answers `owner`; a later provider can read a trusted
/// proxy header without changing any use case.
///
/// Promises:
/// - `UserIdentity::id` is an opaque, filesystem-safe `UserId`. Implementations map an external name
///   (for example `jane.doe@example.org` from a proxy header) to such an id, for example through a
///   stored mapping or a hash, and put the external name in `display_name`.
/// - Asynchronous, so an implementation may look up a user store or validate a token.
///
/// Errors: `PERMISSION_DENIED` when the request cannot be attributed to a user.
#[async_trait]
pub trait IdentityProvider: fmt::Debug + Send + Sync {
    async fn identify(&self, request: &RequestMeta) -> Result<UserIdentity, DomainError>;
}
