//! What a job does with a plugin process: calls it, sends it streams and ends it.

use std::time::Duration;

use fdash_application::plugins::PluginCaller;
use fdash_application::ports::{CancelSignal, KillSignal, OutgoingStream, PluginHostExitReason};
use fdash_contracts::plugin_runtime::CallInfo;
use fdash_domain::DomainError;
use tokio::time::timeout;

use super::{GuestMethod, PluginProcess};

impl PluginProcess {
    /// A guest call of a job, which may take as long as it needs. When the job is cancelled the plugin
    /// hears of it, and its answer is still waited for.
    pub async fn call_until_done<M: GuestMethod>(
        &self,
        caller: impl Into<PluginCaller>,
        signal: &CancelSignal,
        params: impl FnOnce(CallInfo) -> M,
    ) -> Result<M::Answer, DomainError> {
        self.check_running()?;
        let (mut call, _running) = self.begin(caller, params);
        let answer = tokio::select! {
            answer = call.answer() => answer,
            () = signal.cancelled() => {
                self.0.peer.cancel(call.id);
                call.answer().await
            }
        };
        answer.map_err(|error| self.failure(&error))
    }

    /// Opens a binary stream toward the plugin, whose id an answer names.
    pub fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.0.process.open_stream()
    }

    /// Why the process has ended; `None` while it runs.
    pub fn end_reason(&self) -> Option<PluginHostExitReason> {
        self.0.end_reason()
    }

    /// How the process broke the protocol, when it did.
    pub fn protocol_problem(&self) -> Option<String> {
        self.0.state().broken.clone()
    }

    /// Ends the process by closing its link, and kills it when it does not end within `grace`: a job
    /// never waits for plugin code.
    pub async fn stop(&self, grace: Duration) {
        self.request_stop();
        if timeout(grace, self.exited()).await.is_err() {
            self.kill(KillSignal::Kill);
            self.exited().await;
        }
    }
}
