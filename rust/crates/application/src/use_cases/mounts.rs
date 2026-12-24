//! Counterpart of `packages/application/src/use-cases/mounts.ts`.

use fdash_domain::{DomainError, ProviderId, Root, UserIdentity, VfsPath};
use fdash_json::WireText;

use super::not_ported::not_ported;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MountProviderChoice {
    pub id: ProviderId,
    pub label: WireText,
}

/// Providers that can open a file: Enter uses the first of `on_enter`, "Open as" lists `open_as` too.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MountProviderChoices {
    pub on_enter: Vec<MountProviderChoice>,
    pub open_as: Vec<MountProviderChoice>,
}

use_case! {
    /// Which providers of enabled plugins can open a file as a folder (brief 8.6): by extension,
    /// confirmed by a declared signature, read from the first bytes of the file. A folder or another
    /// non-file has none.
    ListMountProviders
}

impl ListMountProviders {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        source: &VfsPath,
    ) -> Result<MountProviderChoices, DomainError> {
        not_ported("ListMountProviders", (&self.deps, identity, source)).await
    }
}

use_case! {
    /// Opens a file as a folder (Enter on an archive, "Open as"): with the given provider when it can
    /// open the file, else the best Enter match. The mount starts idle and stays open while a
    /// client's tabs report it (`mounts.inUse`) or a job reads from it.
    OpenMount
}

impl OpenMount {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        source: &VfsPath,
        provider_id: Option<&ProviderId>,
    ) -> Result<Root, DomainError> {
        not_ported("OpenMount", (&self.deps, identity, source, provider_id)).await
    }
}
