//! Counterpart of `packages/application/src/use-cases/stat-entry.ts`.

use fdash_domain::{DomainError, Entry, UserIdentity, VfsPath};

use_case! {
    /// Metadata of one item (a final symlink is not followed).
    StatEntry
}

impl StatEntry {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        path: &VfsPath,
    ) -> Result<Entry, DomainError> {
        let provider = self.deps.readable_provider(identity, path).await?;
        provider.stat(path).await
    }
}
