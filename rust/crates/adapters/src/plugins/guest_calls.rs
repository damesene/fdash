//! Makes the calls of the core into a plugin process and maps their answers.

use std::time::Duration;

use fdash_application::plugins::PluginCaller;
use fdash_application::ports::{PluginGuestAnswer, PluginGuestCall};
use fdash_contracts::plugin_runtime::{
    Activation, ColumnsComputeParams, CommandsInvokeParams, LifecycleActivateParams,
};
use fdash_domain::DomainError;

use super::mapping::{from_runtime_action, to_runtime_column_entry, to_runtime_command_request};
use super::plugin_process::PluginProcess;

impl PluginProcess {
    /// Makes a call of the core and maps its answer.
    pub(super) async fn answer(
        &self,
        call: PluginGuestCall,
        caller: &PluginCaller,
        limit: Duration,
    ) -> Result<PluginGuestAnswer, DomainError> {
        let identity = &caller.identity;
        Ok(match call {
            PluginGuestCall::Activate(activate) => {
                let event = activate.event.into();
                let activation = Activation { event };
                self.notify(LifecycleActivateParams { activation }, limit)
                    .await?;
                PluginGuestAnswer::Activate(())
            }
            PluginGuestCall::InvokeCommand(invoke) => {
                let request = to_runtime_command_request(&invoke.command_id, invoke.context);
                let params = |call| CommandsInvokeParams { call, request };
                let action = self.call(caller, Some(limit), params).await?;
                PluginGuestAnswer::InvokeCommand(from_runtime_action(action, self.plugin_id())?)
            }
            PluginGuestCall::ComputeColumn(compute) => {
                let params = |call| ColumnsComputeParams {
                    call,
                    column_id: compute.column_id.into(),
                    entries: compute
                        .entries
                        .iter()
                        .map(to_runtime_column_entry)
                        .collect(),
                };
                let values = self.call(caller, Some(limit), params).await?;
                PluginGuestAnswer::ComputeColumn(values)
            }
            PluginGuestCall::OpenMount(open) => {
                self.open_mount(open, identity, limit).await?;
                PluginGuestAnswer::OpenMount(())
            }
            PluginGuestCall::StatMount(stat) => {
                PluginGuestAnswer::StatMount(self.stat_mount(&stat, identity, limit).await?)
            }
            PluginGuestCall::ListMount(list) => {
                PluginGuestAnswer::ListMount(self.list_mount(list, identity, limit).await?)
            }
            PluginGuestCall::ReadMount(read) => {
                PluginGuestAnswer::ReadMount(self.read_mount(read, identity, limit).await?)
            }
            PluginGuestCall::CloseMount(close) => {
                self.close_mount(&close, identity, limit).await;
                PluginGuestAnswer::CloseMount(())
            }
            PluginGuestCall::Render(render) => {
                PluginGuestAnswer::Render(self.render(render, identity, limit).await?)
            }
            PluginGuestCall::RunScreen(screen) => {
                self.run_screen(screen, caller, limit).await?;
                PluginGuestAnswer::RunScreen(())
            }
        })
    }
}
