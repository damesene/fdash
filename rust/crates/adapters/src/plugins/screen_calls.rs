//! Runs a screen of a plugin and serves it what happens there (ADR-0050).

use std::time::Duration;

use fdash_application::plugins::PluginCaller;
use fdash_application::ports::RunScreen;
use fdash_application::screens::ScreenLink;
use fdash_contracts::plugin_runtime::{ErrorCode, ScreenRequest, ScreensRunParams};
use fdash_domain::DomainError;
use tokio::time::timeout;

use super::PluginProcess;
use super::runtime_peer::runtime_error;

/// A plugin that leaves a message for so long hangs, and its host is ended as for any other call.
const TAKES_WITHIN: Duration = Duration::from_secs(10);

impl PluginProcess {
    /// `screens.run`: goes on until the link is closed or the plugin ends it. Being closed is no failure.
    pub(super) async fn run_screen(
        &self,
        screen: RunScreen,
        caller: &PluginCaller,
        limit: Duration,
    ) -> Result<(), DomainError> {
        let link = &*screen.link;
        let request = ScreenRequest {
            screen_id: screen.screen_id.into(),
            opening: screen.opening,
        };
        let (mut call, _running) = self.begin_screen(caller, &screen.link, |call| {
            ScreensRunParams { call, request }
        })?;
        tokio::select! {
            answer = call.answer() => answer.map(drop).map_err(|error| self.failure(&error)),
            () = hangs(link) => {
                let message = "The plugin does not take what happens on its screen".to_owned();
                Err(self.failure(&runtime_error(ErrorCode::Timeout, message)))
            }
            () = link.closed() => {
                self.cancel(call.id);
                if timeout(limit, call.answer()).await.is_ok() {
                    return Ok(());
                }
                let message = "The plugin does not end its closed screen".to_owned();
        Err(self.failure(&runtime_error(ErrorCode::Timeout, message)))
            }
        }
    }
}

/// Waits until a message has waited too long.
async fn hangs(link: &ScreenLink) {
    loop {
        let first = link.waiting_since().await;
        if timeout(TAKES_WITHIN, link.taken(first)).await.is_err() {
            return;
        }
    }
}
