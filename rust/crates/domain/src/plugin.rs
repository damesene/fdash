//! An installed plugin, its status and the changes of status that are allowed.

use crate::errors::{DomainError, DomainErrorCode};
use crate::ids::is_slug;

text_id! {
    /// Identifier of a plugin, from its manifest: lower-case letters, digits and `-`, starting with a
    /// letter or digit, at most 64 characters (`movie-organizer`). Used as a folder name and as the
    /// prefix of the plugin's contribution ids, so it never contains `.`, `/` or `:`.
    PluginId, is_slug, "Plugin id must match ^[a-z0-9][a-z0-9-]{0,63}$"
}

text_enum! {
    /// Where a plugin comes from (brief 8.3).
    PluginSource {
        /// Shipped with fdash.
        Builtin = "builtin",
        /// Installed by the owner.
        Installed = "installed",
    }
}

text_enum! {
    /// What the core does with a plugin. A staged installation is a pending change, not a status: a
    /// new plugin waiting for the next start is listed as `Disabled` with its pending install (brief
    /// 8.4) and cannot be enabled before it is installed.
    PluginStatus {
        /// Its contributions are shown and its host starts on first use.
        Enabled = "enabled",
        /// Switched off by the owner; nothing runs, nothing is shown.
        Disabled = "disabled",
        /// Switched off by the core after repeated crashes (brief 8.10); the owner can enable it
        /// again.
        AutoDisabled = "autoDisabled",
        /// It cannot run on this fdash (invalid package, incompatible plugin API, missing capability); only a
        /// new version of the plugin or of fdash fixes it, so it cannot be enabled.
        Failed = "failed",
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plugin {
    pub id: PluginId,
    pub version: String,
    pub source: PluginSource,
    pub status: PluginStatus,
    /// Why the plugin is not enabled, for the owner. Absent when enabled.
    pub reason: Option<String>,
}

impl Plugin {
    /// Whether the core may start the plugin's code.
    pub fn is_active(&self) -> bool {
        self.status == PluginStatus::Enabled
    }

    /// Enables a plugin the owner or the core switched off; an enabled plugin stays as it is. A failed
    /// plugin cannot be enabled (`CONFLICT` with its reason): the problem is in its package.
    pub fn enable(self) -> Result<Self, DomainError> {
        if self.status == PluginStatus::Failed {
            let reason = self.reason.as_deref().unwrap_or("failed");
            let message = format!("Plugin '{}' cannot run on this fdash: {reason}", self.id);
            return Err(
                DomainError::new(DomainErrorCode::Conflict, message).with_details([
                    ("pluginId", self.id.as_str().into()),
                    ("status", self.status.as_str().into()),
                ]),
            );
        }
        Ok(Self {
            status: PluginStatus::Enabled,
            reason: None,
            ..self
        })
    }

    /// Switches a plugin off on the owner's request; a failed plugin keeps its status and reason.
    #[must_use]
    pub fn disable(self) -> Self {
        match self.status {
            PluginStatus::Failed | PluginStatus::Disabled => self,
            PluginStatus::Enabled | PluginStatus::AutoDisabled => {
                self.stopped(PluginStatus::Disabled, "Disabled by the owner".to_owned())
            }
        }
    }

    /// Switches an enabled plugin off after repeated crashes; any other status is kept.
    #[must_use]
    pub fn auto_disable(self, reason: String) -> Self {
        if self.is_active() {
            self.stopped(PluginStatus::AutoDisabled, reason)
        } else {
            self
        }
    }

    /// Marks a plugin as unable to run, whatever its status, for example after a failed handshake.
    #[must_use]
    pub fn fail(self, reason: String) -> Self {
        self.stopped(PluginStatus::Failed, reason)
    }

    fn stopped(self, status: PluginStatus, reason: String) -> Self {
        Self {
            status,
            reason: Some(reason),
            ..self
        }
    }
}
