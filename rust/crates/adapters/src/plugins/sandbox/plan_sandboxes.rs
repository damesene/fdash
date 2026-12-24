//! Counterpart of `packages/job-runtime/src/plugin-sandbox/plan-sandboxes.ts`, of the processes. The
//! operations are run by the job runtime, which has the files.

use std::collections::HashMap;
use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use fdash_application::plugins::{
    PluginHosts, PluginLease, PluginOperationDeclaration, PluginView, VfsProviderDeclaration,
};
use fdash_application::ports::{
    CancelSignal, KillSignal, PluginGuestAnswer, PluginGuestCall, PluginRegistry, ProcessLauncher,
};
use fdash_contracts::plugin_runtime::RunContext;
use fdash_contracts::{WorkerPluginCode, WorkerPluginSandbox};
use fdash_domain::{DomainError, DomainErrorCode, ProviderId, UserIdentity};
use futures_util::future::join_all;
use tokio::sync::Mutex;

use super::start::{SANDBOX_HELLO_TIMEOUT, SandboxLog, handshake_refusal, start_sandbox, text};
use crate::plugins::plugin_process::{HostImports, PluginProcess};
use crate::process::SandboxHello;

/// A provider call's answer (a `vfs.read` answers with its stream at once).
const VFS_CALL_TIMEOUT: Duration = Duration::from_mins(2);

/// How long a sandbox has to end once its link is closed.
pub const SANDBOX_STOP_GRACE: Duration = Duration::from_secs(2);

/// A plugin of a job.
#[derive(Debug, Clone)]
pub struct SandboxedPlugin {
    pub code: WorkerPluginCode,
    /// Serves its operations; its mounts are served here. Of its own, because every sandbox counts its
    /// calls from 1: another plugin could name one of them.
    pub imports: Arc<dyn HostImports>,
}

/// The plugins of a job and how they start.
#[derive(Clone)]
pub struct PlanSandboxesOptions {
    pub launcher: Arc<dyn ProcessLauncher>,
    pub plugins: Vec<SandboxedPlugin>,
    /// `None` for a job that was given no sandbox: then none of its plugins may run.
    pub launch: Option<(WorkerPluginSandbox, SandboxHello)>,
    pub signal: CancelSignal,
    pub log: SandboxLog,
}

impl fmt::Debug for PlanSandboxesOptions {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PlanSandboxesOptions")
            .field("plugins", &self.plugins)
            .field("launch", &self.launch)
            .finish_non_exhaustive()
    }
}

type Started = Result<PluginProcess, DomainError>;

/// The plugin sandboxes of one plan or download job (ADR-0013): one process per plugin, started on first
/// use, with the context `sandbox`. They serve the job's mounts (VFS provider calls, `source.read` from
/// the mount's source) and run its plugin operations. Cancelling the job kills them.
#[derive(Debug)]
pub struct PlanSandboxes {
    options: PlanSandboxesOptions,
    /// By plugin id, also those that could not start. Held during a start: who asks meanwhile waits.
    started: Mutex<HashMap<String, Started>>,
}

impl PlanSandboxes {
    pub fn new(options: PlanSandboxesOptions) -> Self {
        Self {
            options,
            started: Mutex::default(),
        }
    }

    /// What the job knows of a plugin.
    pub fn plugin(&self, plugin_id: &str) -> Option<&SandboxedPlugin> {
        let mut plugins = self.options.plugins.iter();
        plugins.find(|plugin| plugin.code.id == plugin_id)
    }

    /// The running sandbox of a plugin.
    pub async fn process(&self, plugin_id: &str) -> Started {
        let mut started = self.started.lock().await;
        if let Some(sandbox) = started.get(plugin_id) {
            return sandbox.clone();
        }
        let sandbox = self.start(plugin_id).await;
        started.insert(plugin_id.to_owned(), sandbox.clone());
        sandbox
    }

    /// Ends every sandbox.
    pub async fn close(&self) {
        let started = std::mem::take(&mut *self.started.lock().await);
        let running = started.values().flatten();
        join_all(running.map(|process| process.stop(SANDBOX_STOP_GRACE))).await;
    }

    async fn start(&self, plugin_id: &str) -> Started {
        let options = &self.options;
        let plugin = self.plugin(plugin_id);
        let (Some(plugin), Some((launch, hello))) = (plugin, &options.launch) else {
            let message = format!("The job may not run the plugin '{plugin_id}'");
            let error = DomainError::new(DomainErrorCode::PluginError, message);
            return Err(error.with_details([
                ("pluginId", plugin_id.into()),
                ("reason", "notInJob".into()),
            ]));
        };
        if options.signal.is_cancelled() {
            let message = "The job was cancelled";
            return Err(DomainError::new(DomainErrorCode::Cancelled, message));
        }
        let (imports, log) = (Arc::clone(&plugin.imports), Arc::clone(&options.log));
        let process = start_sandbox(&*options.launcher, &plugin.code, launch, imports, log)?;
        tokio::spawn(kill_on_cancel(process.clone(), options.signal.clone()));
        let answer = process.handshake(hello, RunContext::Sandbox, SANDBOX_HELLO_TIMEOUT);
        let refused = match answer.await {
            Ok(answer) => handshake_refusal(plugin_id, &answer, hello),
            Err(error) => Some(error),
        };
        match refused {
            Some(error) => {
                process.kill(KillSignal::Kill);
                Err(error)
            }
            None => Ok(process),
        }
    }
}

async fn kill_on_cancel(process: PluginProcess, signal: CancelSignal) {
    tokio::select! {
        () = signal.cancelled() => process.kill(KillSignal::Kill),
        () = process.exited() => {}
    }
}

/// The hosts of the plugins that open the job's mounts.
#[async_trait]
impl PluginHosts for PlanSandboxes {
    async fn call_export(
        &self,
        plugin_id: &str,
        call: PluginGuestCall,
        caller: &UserIdentity,
    ) -> Result<PluginGuestAnswer, DomainError> {
        let is_provider_call = matches!(
            call,
            PluginGuestCall::OpenMount(_)
                | PluginGuestCall::StatMount(_)
                | PluginGuestCall::ListMount(_)
                | PluginGuestCall::ReadMount(_)
                | PluginGuestCall::CloseMount(_)
        );
        if !is_provider_call {
            let message = "Only provider calls run in a job's sandbox";
            return Err(DomainError::new(DomainErrorCode::Unsupported, message)
                .with_details([("pluginId", plugin_id.into())]));
        }
        let process = self.process(plugin_id).await?;
        process.answer(call, caller, VFS_CALL_TIMEOUT).await
    }

    /// Sandboxes live as long as their job; nothing idles them out.
    fn lease(&self, _: &str) -> PluginLease {
        PluginLease::new(|| {})
    }

    async fn stop(&self, _: &str) {}

    async fn recycle(&self, _: &str) {}
}

/// The plugins of the job, of which only the providers are known.
#[async_trait]
impl PluginRegistry for PlanSandboxes {
    async fn list(&self) -> Result<Vec<Arc<PluginView>>, DomainError> {
        Ok(Vec::new())
    }

    async fn get(&self, id: &str) -> Result<Arc<PluginView>, DomainError> {
        let message = format!("Unknown plugin '{id}'");
        Err(DomainError::new(DomainErrorCode::NotFound, message))
    }

    async fn vfs_providers(&self) -> Result<Vec<VfsProviderDeclaration>, DomainError> {
        let plugins = self.options.plugins.iter();
        let provided = plugins.flat_map(|plugin| {
            let providers = plugin.code.providers.iter().flatten();
            providers.map(|provider| (text(&plugin.code.id), text(provider)))
        });
        let declarations = provided.map(|(plugin_id, provider)| {
            Ok(VfsProviderDeclaration {
                provider_id: ProviderId::parse(&provider)?,
                plugin_id,
                label: provider.into(),
                extensions: Vec::new(),
                signatures: Vec::new(),
            })
        });
        declarations.collect()
    }

    async fn operations(&self) -> Result<Vec<PluginOperationDeclaration>, DomainError> {
        Ok(Vec::new())
    }
}
