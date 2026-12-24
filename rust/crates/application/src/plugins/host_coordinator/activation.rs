//! No counterpart: how `PluginHostCoordinator` starts a host, in
//! `packages/application/src/plugins/plugin-host-coordinator.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};
use fdash_json::{Json, WireText, from_integer};
use futures_util::FutureExt as _;

use super::slots::{Activation, Phase, SlotId};
use super::{End, Hosts, stopped};
use crate::plugins::incompatibility;
use crate::ports::{Activate, HOST_UNAVAILABLE, PluginGuestCall, PluginHostSpec};

impl Hosts {
    /// The start of the plugin's host to wait for, begun when nobody did; `None` when it runs.
    pub(super) fn activation(
        self: &Arc<Self>,
        plugin_id: &str,
        call: &PluginGuestCall,
        caller: &UserIdentity,
    ) -> Result<Option<Activation>, DomainError> {
        let mut slots = self.slots();
        match slots.get(plugin_id).map(|slot| &slot.phase) {
            Some(Phase::Active(_)) => return Ok(None),
            Some(Phase::Activating(activation)) => return Ok(Some(activation.clone())),
            None => {}
        }
        let spec = self.deps.plugins.host_spec(plugin_id)?;
        let retry_after_ms = slots.retry_at(plugin_id) - self.deps.clock.elapsed();
        if retry_after_ms > 0 {
            let message = format!("Plugin '{plugin_id}' is restarting after a crash");
            let error = DomainError::new(DomainErrorCode::PluginError, message);
            return Err(error.with_details([
                ("pluginId", plugin_id.into()),
                ("reason", "restarting".into()),
                ("retryAfterMs", Json::Number(from_integer(retry_after_ms))),
            ]));
        }
        let hosts = Arc::clone(self);
        let caller = caller.clone();
        let event = activation_event(call);
        let start = |slot| hosts.activate(spec, caller, event, slot).boxed().shared();
        Ok(Some(slots.activating(plugin_id, start)))
    }

    /// Activates a plugin for `slot`. When the slot is no longer the plugin's (the plugin was stopped
    /// meanwhile, and maybe activated again), the outcome changes nothing: no failure is counted, no
    /// later slot is touched, and a host this activation started is released unless a newer one took its
    /// place (M5-9).
    async fn activate(
        self: Arc<Self>,
        spec: PluginHostSpec,
        caller: UserIdentity,
        event: String,
        slot: SlotId,
    ) -> Result<(), DomainError> {
        let plugin_id = spec.plugin_id.as_str();
        let hello = match self.deps.pool.activate(&spec).await {
            Ok(hello) => hello,
            Err(error) => {
                let is_current = self.slots().take_if(plugin_id, |taken| taken.id == slot);
                if is_current && is_of_the_plugin(&error) {
                    self.failed(plugin_id, &error.message).await;
                }
                return Err(error);
            }
        };
        if let Some(refusal) = incompatibility(&hello, &self.deps.offer) {
            if !self.slots().stop_if(plugin_id, |taken| taken.id == slot) {
                return Err(self.superseded(plugin_id).await);
            }
            let fields = [
                ("pluginId", plugin_id.into()),
                ("reason", refusal.as_str().into()),
            ];
            let logger = &self.deps.logger;
            logger.warn("Plugin refused at the handshake", fields);
            self.end(plugin_id, End::Release).await;
            if let Err(error) = self.deps.plugins.fail(plugin_id, &refusal).await {
                self.not_stored("Could not mark the plugin as failed", plugin_id, &error);
            }
            let error = DomainError::new(DomainErrorCode::PluginError, refusal);
            return Err(error.with_details([
                ("pluginId", plugin_id.into()),
                ("reason", "handshake".into()),
            ]));
        }
        if !self.slots().is_current(plugin_id, slot) {
            return Err(self.superseded(plugin_id).await);
        }
        let timeout = self.deps.limits.call_timeout;
        let activate = Activate { event };
        let activated = self
            .deps
            .pool
            .call(plugin_id, activate, caller, timeout)
            .await;
        if let Err(error) = activated {
            if self.slots().stop_if(plugin_id, |taken| taken.id == slot) {
                self.end(plugin_id, End::Kill).await;
                if is_of_the_plugin(&error) {
                    self.failed(plugin_id, &error.message).await;
                }
            }
            return Err(error);
        }
        let now = self.deps.clock.elapsed();
        if self.slots().activated(plugin_id, slot, now) {
            Ok(())
        } else {
            Err(self.superseded(plugin_id).await)
        }
    }

    async fn superseded(&self, plugin_id: &str) -> DomainError {
        let is_free = {
            let mut slots = self.slots();
            let is_free = slots.get(plugin_id).is_none();
            if is_free {
                slots.stop(plugin_id);
            }
            is_free
        };
        if is_free {
            self.end(plugin_id, End::Release).await;
        }
        stopped(plugin_id, "The plugin was stopped while it started")
    }
}

/// Whether a failed start counts against the plugin: not when fdash could not start its host or was told to stop it.
fn is_of_the_plugin(error: &DomainError) -> bool {
    let details = error.details.as_ref();
    let reason = details.and_then(|details| details.get("reason")?.as_text());
    let reason = reason.map(WireText::to_string_lossy);
    !matches!(reason.as_deref(), Some(HOST_UNAVAILABLE | "stopped"))
}

/// The activation event (brief 8.4) a call starts its plugin with: `onCommand:<id>`, ...
fn activation_event(call: &PluginGuestCall) -> String {
    match call {
        PluginGuestCall::InvokeCommand(call) => format!("onCommand:{}", call.command_id),
        PluginGuestCall::OpenMount(call) => format!("onVfsProvider:{}", call.provider_id),
        PluginGuestCall::ComputeColumn(call) => format!("onColumn:{}", call.column_id),
        PluginGuestCall::Render(call) => format!("onRendition:{}", call.rendition_id),
        _ => "onStartup".to_owned(),
    }
}
