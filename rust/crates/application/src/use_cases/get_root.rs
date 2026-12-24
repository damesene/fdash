//! Counterpart of `packages/application/src/use-cases/get-root.ts`.

use fdash_domain::{DomainError, Root, UserIdentity, VfsPath};

use crate::ports::AccessAction;

use_case! {
    /// The root a path is in: a configured root, or the mount a path inside an archive belongs to
    /// (opened on demand, so a tab restored after a restart works). A mount is labelled with its
    /// source file's name.
    GetRoot
}

impl GetRoot {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        path: &VfsPath,
    ) -> Result<Root, DomainError> {
        let action = AccessAction::Read;
        self.deps.check_path(identity, action, path).await?;
        self.deps.resolver.root(path).await
    }
}
