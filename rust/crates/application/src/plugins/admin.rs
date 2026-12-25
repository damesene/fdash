//! What the use cases may do with plugins (`PluginAdmin`) and with their processes (`PluginHosts`).

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, UserIdentity};

use super::{PluginPages, PluginSourceKnown, PluginView};
use crate::ports::{GuestExport, PluginGuestAnswer, PluginGuestCall, PluginRegistry};

/// Changes plugins; implemented by `PluginManager`. Errors: `NOT_FOUND` for an unknown plugin.
#[async_trait]
pub trait PluginAdmin: PluginRegistry {
    /// Allows the plugin to run; `CONFLICT` for one that cannot (its status is failed).
    async fn enable(&self, id: &str) -> Result<Arc<PluginView>, DomainError>;

    async fn disable(&self, id: &str) -> Result<Arc<PluginView>, DomainError>;

    /// Where an enabled plugin's pages are (brief 8.7); `NOT_FOUND` when it has none or is not enabled.
    async fn pages(&self, id: &str) -> Result<PluginPages, DomainError>;

    /// Where the plugin of this id came from, as far as fdash knows.
    fn source_of(&self, id: &str) -> PluginSourceKnown;

    /// Reads the staged changes again and announces the plugins, after one was staged or cancelled.
    async fn refresh_pending(&self);
}

/// Calls into plugin code, starting and stopping hosts as needed; implemented by
/// `PluginHostCoordinator`.
#[async_trait]
pub trait PluginHosts: fmt::Debug + Send + Sync {
    /// Calls an export of a plugin's server code, activating the plugin first when needed. Failures of
    /// the plugin are `PLUGIN_ERROR` (`details.reason`: `timeout`, `restarting` with `retryAfterMs`,
    /// `handshake`, ...), a plugin that is not enabled is `PLUGIN_ERROR` with its status.
    async fn call_export(
        &self,
        plugin_id: &str,
        call: PluginGuestCall,
        caller: &UserIdentity,
    ) -> Result<PluginGuestAnswer, DomainError>;

    /// Keeps an active plugin's host from idle shutdown until the lease is dropped, while work started
    /// by a call goes on after it returned (a file streaming out of a mount).
    fn lease(&self, plugin_id: &str) -> PluginLease;

    /// Stops a plugin's host (it was disabled).
    async fn stop(&self, plugin_id: &str);

    /// Stops a plugin's host without counting a failure, so the next call starts a fresh one: the
    /// rendition plugin's host after a failed render, since a WebAssembly codec's memory never
    /// shrinks and may be left in a bad state (ADR-0034).
    async fn recycle(&self, plugin_id: &str);
}

impl dyn PluginHosts {
    /// [`PluginHosts::call_export`] with the answer of this export.
    pub async fn call<E: GuestExport>(
        &self,
        plugin_id: &str,
        export: E,
        caller: &UserIdentity,
    ) -> Result<E::Answer, DomainError> {
        let answer = self.call_export(plugin_id, export.into(), caller).await?;
        E::answer(plugin_id, answer)
    }
}

/// Ends when it is dropped.
#[must_use = "dropping it ends the lease"]
pub struct PluginLease(Option<Box<dyn FnOnce() + Send + Sync>>);

impl PluginLease {
    pub fn new(release: impl FnOnce() + Send + Sync + 'static) -> Self {
        Self(Some(Box::new(release)))
    }

    /// The lease of a plugin whose host does not run: there is nothing to keep.
    pub fn none() -> Self {
        Self(None)
    }
}

impl Drop for PluginLease {
    fn drop(&mut self) {
        if let Some(release) = self.0.take() {
            release();
        }
    }
}

impl fmt::Debug for PluginLease {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("PluginLease")
    }
}
