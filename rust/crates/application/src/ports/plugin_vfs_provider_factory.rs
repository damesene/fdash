//! Counterpart of `packages/application/src/ports/plugin-vfs-provider-factory.ts`.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, MountSpec, VfsPath};

use super::VfsProvider;

/// What [`PluginVfsProviderFactory::open`] needs to open a file as a folder.
#[derive(Debug, Clone)]
pub struct MountOpenRequest {
    /// The mount's root directory (its mount is `spec`).
    pub root: VfsPath,
    pub spec: MountSpec,
    /// Provider of the root holding the source file (itself a mount for an archive in an archive).
    pub source: Arc<dyn VfsProvider>,
}

/// Opens files as folders through VFS providers contributed by plugins (brief 8.6, ADR-0003).
///
/// Promises:
/// - The provider code runs in the plugin's host process, never in the server process. It reads the
///   source only through random-access reads that the core serves from `source`, so nested archives
///   and remote roots work the same way and the plugin never gets an OS path.
/// - The returned provider has the root `request.root`, is not writable (v1), answers every mutation
///   with `ROOT_READ_ONLY`, and streams reads (ranges supported).
/// - `dispose` releases the provider in the host.
///
/// Errors: `NOT_FOUND` (source or provider missing, plugin disabled), `UNSUPPORTED` (the file is
/// not in the provider's format), `PLUGIN_ERROR` (the plugin failed).
#[async_trait]
pub trait PluginVfsProviderFactory: fmt::Debug + Send + Sync {
    async fn open(&self, request: MountOpenRequest) -> Result<Arc<dyn VfsProvider>, DomainError>;
}
