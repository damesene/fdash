//! The files of plugin pages, and the URLs by which a page reads a user's file.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, UserIdentity, VfsPath};

use super::file_capability::{CapabilityKind, FileCapability};
use super::{ChooseRange, FileContent, FileUrlGrant, ReadContent, UseCaseDeps};
use crate::ports::{AccessAction, PluginAsset};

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
        let deps = &self.deps;
        deps.check_plugin(identity, AccessAction::Read, plugin_id)
            .await?;
        let missing = || {
            DomainError::new(DomainErrorCode::NotFound, "No such plugin file")
                .with_details([("pluginId", plugin_id.into()), ("file", file.into())])
        };
        let pages = deps.plugins.pages(plugin_id).await.map_err(|_| missing())?;
        let segments: Vec<_> = file.split('/').map(str::to_owned).collect();
        let is_plain = |segment: &String| !matches!(segment.as_str(), "" | "." | "..");
        let is_below =
            |folder: &Vec<String>| folder.len() < segments.len() && segments.starts_with(folder);
        let is_page_file = pages.version == version
            && segments.iter().all(is_plain)
            && pages.folders.iter().any(is_below);
        if !is_page_file {
            return Err(missing());
        }
        deps.plugin_assets.read(&pages.location, &segments).await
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
        let kind = CapabilityKind::Content;
        FileCapability::grant(&self.deps, identity, plugin_id, path, kind).await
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
        let capability = FileCapability::check(&self.deps, token, CapabilityKind::Content).await?;
        let identity = capability.identity();
        let content = &self.content;
        content.execute(&identity, &capability.path, range).await
    }
}
