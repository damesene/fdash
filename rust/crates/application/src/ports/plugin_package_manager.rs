//! Port: takes uploaded plugin packages and applies them at the next start.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, text_enum};
use fdash_json::WireText;

use super::ByteSource;
use crate::plugins::{PluginManifestInfo, PluginPendingChange, PluginPermissions};

text_enum! {
    /// When a package change takes effect. v1 adapters always answer `AfterRestart` (brief 8.4).
    PluginChangeEffect {
        AfterRestart = "afterRestart",
        Now = "now",
    }
}

/// An uploaded plugin package, as a stream of bytes with its declared size (when known).
pub struct PluginPackageUpload {
    pub file_name: String,
    /// The size the client announced (`Content-Length`); the adapter still counts what arrives.
    pub size_bytes: Option<u64>,
    pub data: ByteSource,
    /// The repository it was downloaded from; absent for a package the owner uploads.
    pub origin: Option<PackageOrigin>,
}

/// What a plugin repository says a package is (ADR-0047). A package that is another plugin or version is refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageOrigin {
    pub repository: String,
    pub plugin_id: String,
    pub version: String,
    /// The installed version may have the same number: it came from elsewhere.
    pub replaces_same_version: bool,
}

impl fmt::Debug for PluginPackageUpload {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("PluginPackageUpload");
        fields.field("file_name", &self.file_name);
        fields
            .field("size_bytes", &self.size_bytes)
            .finish_non_exhaustive()
    }
}

/// An unpacked and checked package waiting for the owner's confirmation (OQ-4).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StagedPluginPackage {
    pub token: String,
    pub plugin_id: String,
    pub name: WireText,
    pub description: Option<WireText>,
    pub version: String,
    /// What the package asks for (brief 8.8), shown before the owner confirms.
    pub permissions: PluginPermissions,
    /// The installed version it replaces; absent for a new plugin.
    pub upgrade_from: Option<String>,
    /// That version is newer.
    pub is_downgrade: bool,
    /// fdash knows a plugin of this id from another source, whose settings and data go unless the owner keeps
    /// them. The use case says so; an adapter answers false.
    pub is_other_source: bool,
    /// When the staged package is discarded unless confirmed (milliseconds since the epoch).
    pub expires_at: i64,
}

/// A pending change waiting for the next start.
#[derive(Debug, Clone, PartialEq)]
pub struct PendingPluginChange {
    pub plugin_id: String,
    pub change: PluginPendingChange,
    /// The staged package's manifest (install and upgrade), so a new plugin can be listed already.
    pub manifest: Option<PluginManifestInfo>,
    /// A removal also deletes the plugin's settings and stored data.
    pub delete_data: bool,
    /// The repository the staged package came from.
    pub repository: Option<String>,
    /// The owner keeps the settings and data of a plugin of the same id from another source.
    pub keep_data: bool,
}

/// What applying one pending change at startup did.
#[derive(Debug, Clone, PartialEq)]
pub struct AppliedPluginChange {
    pub change: PendingPluginChange,
    /// Set when it failed; the change then stays pending and is tried again at the next start.
    pub error: Option<DomainError>,
    /// The package is where plugins run from. With an error it must not run: whose data it would find is not known.
    pub is_in_place: bool,
}

/// Installs, upgrades and removes plugin packages (brief 8.4, ADR-0012, OQ-4).
///
/// v1 stages every change in a pending area and applies it at the next start (`apply_pending`). An
/// adapter that installs live answers `Now` instead: use cases, contracts and the UI handle both, so
/// live installation needs no change outside adapters.
///
/// Use-case order, fixed for both effects: (1) `stage_install`; (2) the owner confirms the
/// permissions; (3) when the change takes effect now, cancel the plugin's running tasks and
/// `PluginHostPool::release` it (upgrade, removal); (4) `commit` or `stage_remove`; (5) publish
/// `PluginsChanged`. `PluginRegistry` reflects the result of step 4 immediately: a pending change for
/// `AfterRestart`, the new state for `Now`.
///
/// Promises:
/// - `stage_install` unpacks to a temporary location, validates the manifest and the range of plugin API versions,
///   rejects ids of built-in plugins (`CONFLICT`), the version already installed (`CONFLICT`) and
///   packages over the size limits (`VALIDATION_ERROR`), and one that is not what its origin says, and never activates anything. The
///   permissions the package requests are returned so the use case can ask the owner to confirm
///   before `commit`. A staged package is discarded when it expires unconfirmed.
/// - A plugin has at most one pending change; a new one replaces the previous one. While an applied one is not
///   finished, a new one is refused (`CONFLICT`, `details.reason` `restartFirst`).
/// - Nothing outside the plugin directories and the plugin's data folder is written.
///
/// Errors: `VALIDATION_ERROR` for an invalid package, `CONFLICT` for a built-in id or the installed
/// version, `NOT_FOUND` for an unknown plugin, token or pending change, `IO_ERROR` for storage
/// failures.
#[async_trait]
pub trait PluginPackageManager: fmt::Debug + Send + Sync {
    /// When changes made through this adapter take effect. Known before any change is made.
    fn change_effect(&self) -> PluginChangeEffect;

    /// Unpacks and validates a package; returns a staging token and what it asks for.
    async fn stage_install(
        &self,
        upload: PluginPackageUpload,
    ) -> Result<StagedPluginPackage, DomainError>;

    /// Confirms a staged install or upgrade after the owner accepted its permissions. `keep_data` is remembered
    /// with the change.
    async fn commit(
        &self,
        token: &str,
        keep_data: bool,
    ) -> Result<PendingPluginChange, DomainError>;

    /// Marks an installed plugin for removal; built-in plugins cannot be removed (`CONFLICT`).
    async fn stage_remove(
        &self,
        plugin_id: &str,
        delete_data: bool,
    ) -> Result<PendingPluginChange, DomainError>;

    /// Discards a plugin's pending change (`NOT_FOUND` when it has none).
    async fn cancel_pending(&self, plugin_id: &str) -> Result<(), DomainError>;

    async fn list_pending(&self) -> Result<Vec<PendingPluginChange>, DomainError>;

    /// Deletes the settings and the data folder of a plugin. Only while it does not run: at the start.
    async fn delete_data(&self, plugin_id: &str) -> Result<(), DomainError>;

    /// Forgets an applied change after everything about it is done (its source noted, data deleted). Until then every
    /// `apply_pending` answers it again, without `error` and without doing it twice, so a start that stopped is
    /// finished by the next one. An error leaves only files behind; the next start tries again.
    async fn finish_applied(&self, plugin_id: &str) -> Result<(), DomainError>;

    /// Applies pending changes (remove, upgrade, install) and discards staged packages that were never
    /// confirmed. Called once at startup before plugins load. A failing change is reported per plugin,
    /// stays pending and never stops the server. An applied one is not listed as pending any more, but stays until
    /// `finish_applied`.
    async fn apply_pending(&self) -> Vec<AppliedPluginChange>;
}
