//! Counterpart of `packages/application/src/use-cases/read-access.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, UserIdentity, VfsPath};

use super::UseCaseDeps;
use crate::ports::{AccessAction, AccessResource, VfsProvider};

impl UseCaseDeps {
    /// Asks the access policy for `action` on `path`.
    pub(crate) async fn check_path(
        &self,
        identity: &UserIdentity,
        action: AccessAction,
        path: &VfsPath,
    ) -> Result<(), DomainError> {
        let resource = AccessResource::Path(path.clone());
        self.access.check(identity, action, resource).await
    }

    /// Asks the access policy for `read` on `path`, then resolves its provider (opening mounts).
    pub(crate) async fn readable_provider(
        &self,
        identity: &UserIdentity,
        path: &VfsPath,
    ) -> Result<Arc<dyn VfsProvider>, DomainError> {
        self.check_path(identity, AccessAction::Read, path).await?;
        self.resolver.provider(path).await
    }
}
