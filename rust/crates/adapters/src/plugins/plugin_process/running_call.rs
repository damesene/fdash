//! A guest call that runs in the name of a user: who that is, and which screen it draws, until it ends.

use std::sync::Arc;

use fdash_application::plugins::PluginCaller;
use fdash_application::screens::ScreenLink;
use fdash_contracts::plugin_runtime::CallInfo;
use fdash_domain::DomainError;

use super::super::runtime_peer::GuestCall;
use super::{GuestMethod, PluginProcess, Shared, to_runtime_caller};

impl PluginProcess {
    /// Sends a guest call that acts for `caller`, who is remembered until the second value is dropped.
    pub(super) fn begin<M: GuestMethod>(
        &self,
        caller: impl Into<PluginCaller>,
        params: impl FnOnce(CallInfo) -> M,
    ) -> (GuestCall<'_, M>, RunningCall<'_>) {
        let caller = caller.into();
        let call = self.0.peer.start(|id| {
            let runtime_caller = to_runtime_caller(&caller.identity);
            self.0.state().callers.insert(id, caller);
            self.0.streams.call_started(id);
            params(CallInfo {
                id,
                caller: runtime_caller,
            })
        });
        let running = RunningCall {
            shared: &self.0,
            id: call.id,
        };
        (call, running)
    }

    /// Sends the guest call of a screen, whose host imports `link` serves until the second value is dropped.
    pub(in crate::plugins) fn begin_screen<M: GuestMethod>(
        &self,
        caller: &PluginCaller,
        link: &Arc<ScreenLink>,
        params: impl FnOnce(CallInfo) -> M,
    ) -> Result<(GuestCall<'_, M>, RunningCall<'_>), DomainError> {
        self.check_running()?;
        Ok(self.begin(caller, |call| {
            self.0.state().screens.insert(call.id, Arc::clone(link));
            params(call)
        }))
    }

    /// Tells the plugin that nobody waits for a call any more; its answer still comes.
    pub(in crate::plugins) fn cancel(&self, call: u64) {
        self.0.peer.cancel(call);
    }
}

/// Forgets a call when it ends or is given up.
pub(in crate::plugins) struct RunningCall<'a> {
    shared: &'a Shared,
    id: u64,
}

impl Drop for RunningCall<'_> {
    fn drop(&mut self) {
        let mut state = self.shared.state();
        state.callers.remove(&self.id);
        state.screens.remove(&self.id);
        drop(state);
        self.shared.streams.call_ended(self.id);
    }
}
