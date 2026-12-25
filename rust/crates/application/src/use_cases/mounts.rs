//! Opens a file as a folder, and tells which plugins can.

use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, EntryKind, MountSpec, ProviderId, Root, UserIdentity, VfsPath,
};
use fdash_json::WireText;
use futures_util::StreamExt as _;

use super::UseCaseDeps;
use crate::mounts::{
    DetectedVfsProviders, SOURCE_CHANGED_REASON, detect_vfs_providers, signature_length,
};
use crate::plugins::VfsProviderDeclaration;
use crate::ports::{ListOptions, ReadOptions, VfsProvider};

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
        let detected = detect(&self.deps, identity, source).await?;
        let choices = |found: Vec<VfsProviderDeclaration>| {
            let choice = |known: VfsProviderDeclaration| MountProviderChoice {
                id: known.provider_id,
                label: known.label,
            };
            found.into_iter().map(choice).collect()
        };
        Ok(MountProviderChoices {
            on_enter: choices(detected.on_enter),
            open_as: choices(detected.open_as),
        })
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
        let detected = detect(&self.deps, identity, source).await?;
        let mut on_enter = detected.on_enter.into_iter();
        let chosen = match provider_id {
            None => on_enter.next(),
            Some(id) => on_enter
                .chain(detected.open_as)
                .find(|known| known.provider_id == *id),
        };
        let Some(chosen) = chosen else {
            let path = ("path", source.to_string().into());
            let provider = provider_id.map(|id| ("providerId", id.as_str().into()));
            let message = "No enabled plugin can open this file as a folder";
            return Err(DomainError::new(DomainErrorCode::Unsupported, message)
                .with_details([path].into_iter().chain(provider)));
        };
        let root = VfsPath::mount_root(MountSpec {
            source: source.clone(),
            provider_id: chosen.provider_id,
        })?;
        let resolver = &self.deps.resolver;
        let opened = resolver.root(&root).await?;
        // A mount still open from before the archive was replaced closes on its first listing: open
        // the new archive then, instead of showing the user a closed mount.
        match self.probe(&root).await {
            Err(error) if is_source_changed(&error) => resolver.root(&root).await,
            _ => Ok(opened),
        }
    }

    async fn probe(&self, root: &VfsPath) -> Result<(), DomainError> {
        let provider = self.deps.resolver.provider(root).await?;
        provider.list(root, ListOptions::default()).await?;
        Ok(())
    }
}

fn is_source_changed(error: &DomainError) -> bool {
    let details = error.details.as_ref();
    let reason = details.and_then(|details| details.get("reason")?.as_text()?.as_str());
    reason == Some(SOURCE_CHANGED_REASON)
}

async fn detect(
    deps: &UseCaseDeps,
    identity: &UserIdentity,
    source: &VfsPath,
) -> Result<DetectedVfsProviders, DomainError> {
    let provider = deps.readable_provider(identity, source).await?;
    let entry = provider.stat(source).await?;
    let declarations = deps.plugins.vfs_providers().await?;
    let name = source.name().filter(|_| entry.kind == EntryKind::File);
    match name {
        Some(name) if !declarations.is_empty() => {
            let head = read_head(&provider, source, signature_length(&declarations)).await?;
            Ok(detect_vfs_providers(name, &head, declarations))
        }
        _ => Ok(DetectedVfsProviders::default()),
    }
}

/// The first `length` bytes of a file (fewer when it is shorter).
async fn read_head(
    provider: &Arc<dyn VfsProvider>,
    path: &VfsPath,
    length: usize,
) -> Result<Vec<u8>, DomainError> {
    let mut head = Vec::with_capacity(length);
    if length == 0 {
        return Ok(head);
    }
    let end = u64::try_from(length).unwrap_or(u64::MAX);
    let options = ReadOptions {
        at_most: true,
        ..ReadOptions::between(0, end)
    };
    let mut data = provider.read(path, options).await?.data;
    while head.len() < length
        && let Some(chunk) = data.next().await
    {
        let chunk = chunk.map_err(|_| {
            DomainError::new(DomainErrorCode::IoError, "The file could not be read")
                .with_details([("path", path.to_string().into())])
        })?;
        head.extend(chunk.iter().take(length - head.len()));
    }
    Ok(head)
}
