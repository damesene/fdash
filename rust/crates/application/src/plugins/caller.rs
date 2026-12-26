//! Whom a call into a plugin acts for.

use fdash_domain::{DeviceKind, UserIdentity};

/// Whom a call into a plugin acts for, and on what kind of device the user asked for it: `settings.get` answers the
/// plugin the values of that device (ADR-0053). An identity alone is work that all devices share (a rendition, a
/// mounted archive) or that nobody asked for, with the values of Everywhere.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginCaller {
    pub identity: UserIdentity,
    pub device: Option<DeviceKind>,
}

impl From<UserIdentity> for PluginCaller {
    fn from(identity: UserIdentity) -> Self {
        let device = None;
        Self { identity, device }
    }
}

impl From<&UserIdentity> for PluginCaller {
    fn from(identity: &UserIdentity) -> Self {
        identity.clone().into()
    }
}

impl From<&Self> for PluginCaller {
    fn from(caller: &Self) -> Self {
        caller.clone()
    }
}
