//! Counterpart of `packages/application/src/ports/plugin-discovery.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, PluginSource};

use crate::plugins::PluginManifestInfo;

/// A plugin package found on disk.
#[derive(Debug, Clone, PartialEq)]
pub struct DiscoveredPlugin {
    pub source: PluginSource,
    /// An opaque text chosen by the adapter (an OS folder); the core passes it back to
    /// `PluginHostPool` and never shows it.
    pub location: String,
    pub package: Result<PluginManifestInfo, UnreadablePackage>,
}

/// A package that cannot be read: its folder is listed as a failed plugin with the problem.
#[derive(Debug, Clone, PartialEq)]
pub struct UnreadablePackage {
    /// The folder name, which should be the plugin id.
    pub folder_id: String,
    /// The version folder of an installed plugin, when known.
    pub version: Option<String>,
    pub problem: DomainError,
}

/// Finds the plugin packages present at startup (brief 8.3): built-in plugins shipped with fdash and
/// plugins installed by the owner. Reads manifests only; never runs plugin code.
///
/// Promises:
/// - Every package folder appears exactly once, valid or invalid, in a stable order (built-in
///   first, then installed, each by id).
/// - An installed plugin has one version folder; when there are several, the newest is used and the
///   others are ignored (applying staged changes at startup leaves only one).
/// - The manifest's `id` (and for installed plugins its `version`) matches its folder; otherwise
///   the package is invalid (`VALIDATION_ERROR`).
/// - The server entry named by the manifest exists inside the package folder.
/// - Never fails as a whole: an unreadable plugins folder is logged and yields no plugins.
#[async_trait]
pub trait PluginDiscovery: fmt::Debug + Send + Sync {
    async fn discover(&self) -> Vec<DiscoveredPlugin>;
}
