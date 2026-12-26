//! Opens the described screens of plugins and hands on what happens on them (ADR-0050).

use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};
use fdash_json::Json;

use crate::plugins::PluginCaller;
use crate::ports::AccessAction;
use crate::screens::NewScreen;

/// The capability a plugin declares for its screens (ADR-0020).
pub(super) const SCREENS: &str = "screens";

use_case! {
    /// Opens a screen that an enabled plugin declares. What it shows comes as events.
    OpenPluginScreen
}

impl OpenPluginScreen {
    pub async fn execute(
        &self,
        caller: &PluginCaller,
        screen: NewScreen,
    ) -> Result<(), DomainError> {
        let deps = &self.deps;
        let plugin_id = &screen.plugin_id;
        let action = AccessAction::Control;
        let identity = &caller.identity;
        deps.check_plugin(identity, action, plugin_id).await?;
        let plugin = deps.plugin_of_page(plugin_id, &[SCREENS]).await?;
        if !plugin.screens.iter().any(|own| own.id == screen.screen_id) {
            let message = format!("Plugin '{plugin_id}' has no screen '{}'", screen.screen_id);
            return Err(DomainError::new(DomainErrorCode::NotFound, message));
        }
        deps.screens.open(caller, screen)
    }
}

use_case! {
    /// Hands on what happened on an open screen, each message with its number.
    SendScreenMessages
}

impl SendScreenMessages {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        (plugin_id, screen_id): (&str, &str),
        session: &str,
        messages: Vec<(u64, Json)>,
    ) -> Result<(), DomainError> {
        let deps = &self.deps;
        let action = AccessAction::Control;
        deps.check_plugin(identity, action, plugin_id).await?;
        let screen = (plugin_id, screen_id);
        deps.screens.send(identity, screen, session, messages)
    }
}

use_case! {
    /// Closes a screen; one that is not open is no error.
    ClosePluginScreen
}

impl ClosePluginScreen {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        (plugin_id, screen_id): (&str, &str),
        session: &str,
    ) -> Result<(), DomainError> {
        let deps = &self.deps;
        let action = AccessAction::Control;
        deps.check_plugin(identity, action, plugin_id).await?;
        let screen = (plugin_id, screen_id);
        deps.screens.close(identity, screen, session);
        Ok(())
    }
}
