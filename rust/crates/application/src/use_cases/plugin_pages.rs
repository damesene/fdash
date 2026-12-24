//! Counterpart of `packages/application/src/use-cases/plugin-pages.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, UserIdentity, VfsPath};

use super::not_ported::not_ported;
use super::{ChooseRange, FileContent, ReadContent, UseCaseDeps};
use crate::ports::PluginAsset;

/// How long a capability URL for file content stays valid (brief 8.7: at most 3600 s; C-33).
pub const FILE_URL_SECONDS: u32 = 3600;

/// A file URL for a plugin page: the token the client turns into a URL, and how long it lasts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileUrlGrant {
    pub token: String,
    pub expires_in_seconds: u32,
}

use_case! {
    /// A file of an enabled plugin's pages (brief 8.7, 14.1 item 6): only the plugin's current version,
    /// only below the folder of one of its pages or `assets/`, so its server code and manifest are
    /// never served. `NOT_FOUND` for anything else.
    ReadPluginAsset
}

impl ReadPluginAsset {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        version: &str,
        file: &str,
    ) -> Result<PluginAsset, DomainError> {
        let inputs = (&self.deps, identity, plugin_id, version, file);
        not_ported("ReadPluginAsset", inputs).await
    }
}

use_case! {
    /// A capability for reading one file (brief 8.7 `file.url`, C-33): only for an enabled plugin whose
    /// manifest grants reading files, only for a file the caller may read. The token is signed
    /// (`UrlSigner`) and expires after [`FILE_URL_SECONDS`]; nothing is stored.
    CreateFileUrl
}

impl CreateFileUrl {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        path: &VfsPath,
    ) -> Result<FileUrlGrant, DomainError> {
        not_ported("CreateFileUrl", (&self.deps, identity, plugin_id, path)).await
    }
}

/// File content by capability (C-33): the token names the file, the user and the plugin. Refused with
/// `PERMISSION_DENIED` when the token is not ours, expired, or its plugin is no longer enabled or may no
/// longer read files; then read as that user (`ReadContent`, access checked again).
#[derive(Debug, Clone)]
pub struct ReadContentByCapability {
    deps: Arc<UseCaseDeps>,
    content: Arc<ReadContent>,
}

impl ReadContentByCapability {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, content: &Arc<ReadContent>) -> Self {
        Self {
            deps: Arc::clone(deps),
            content: Arc::clone(content),
        }
    }

    pub async fn execute(
        &self,
        token: &str,
        range: ChooseRange<'_>,
    ) -> Result<FileContent, DomainError> {
        let inputs = (&self.deps, &self.content, token, range);
        not_ported("ReadContentByCapability", inputs).await
    }
}
