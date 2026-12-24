//! Counterpart of `packages/application/src/ports/plugin-registry.ts`.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::DomainError;

use crate::plugins::{PluginOperationDeclaration, PluginView, VfsProviderDeclaration};

/// Installed and built-in plugins with their status, as found at startup (brief 8.3). Implemented by
/// the application's `PluginManager`; mounts and plugin jobs read contributions through it.
///
/// Errors: `NOT_FOUND` for an unknown plugin.
#[async_trait]
pub trait PluginRegistry: fmt::Debug + Send + Sync {
    async fn list(&self) -> Result<Vec<Arc<PluginView>>, DomainError>;

    async fn get(&self, id: &str) -> Result<Arc<PluginView>, DomainError>;

    /// VFS providers of enabled plugins, for opening files as folders.
    async fn vfs_providers(&self) -> Result<Vec<VfsProviderDeclaration>, DomainError>;

    /// Operations of enabled plugins (pack, unpack, ...).
    async fn operations(&self) -> Result<Vec<PluginOperationDeclaration>, DomainError>;
}
