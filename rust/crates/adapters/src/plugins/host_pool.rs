//! Counterpart of `packages/adapters-node/src/plugins/fork-plugin-host-pool.ts`.

mod options;
mod table;

use std::ffi::OsStr;
use std::path::PathBuf;
use std::sync::{Arc, PoisonError};
use std::time::Duration;

use async_trait::async_trait;
use fdash_application::ports::{
    KillSignal, PluginGuestAnswer, PluginHelloAnswer, PluginHostCall, PluginHostListener,
    PluginHostPool, PluginHostSpec, ProcessPermissions, ProcessSpec, Program,
};
use fdash_contracts::plugin_runtime::{LifecycleDeactivateParams, RunContext};
use fdash_contracts::{CompiledPlugin, plugin_host_args};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;
use futures_util::future::join_all;
use tokio::task::spawn_blocking;
use tokio::time::timeout;

use super::compiled_plugins::CompileFor;
use super::leftover_hosts::HostOwner;
use super::plugin_package_digest;
use super::plugin_process::{Imports, PluginProcess};
use super::wasm_program::plugin_program;

use table::{Host, Shared};

pub use options::{PluginHostPoolOptions, TrustedWorkerPlugin};

/// The capability a host started with `--allow-worker` offers in addition (ADR-0034).
const WASM_THREADS: &str = "wasm.threads";
/// How long a killed host may take to be gone.
const KILLED_GRACE: Duration = Duration::from_secs(3);

/// One plugin host process per plugin (brief 8.4), started through `ProcessLauncher` with the Node
/// permission model (ADR-0003): read access to the host code and the plugin's folder, no writes, no
/// network (whatever the manifest lists: a plugin's HTTP goes through the core, M5-1), no child
/// processes, and no workers except for a trusted built-in plugin whose package digest the core
/// recorded (ADR-0034). Process mechanics only; lifecycle policy is the application's
/// `PluginHostCoordinator`. Its calls need a tokio runtime.
#[derive(Debug)]
pub struct ChildPluginHostPool {
    options: PluginHostPoolOptions,
    shared: Arc<Shared>,
}

impl ChildPluginHostPool {
    pub fn new(options: PluginHostPoolOptions) -> Self {
        Self {
            options,
            shared: Arc::default(),
        }
    }

    fn host(&self, plugin_id: &str) -> Option<Host> {
        self.shared.hosts().by_plugin.get(plugin_id).cloned()
    }

    /// Ends the plugin's running host, if any, and starts the one of activation `run`. Fails when the plugin was
    /// stopped or activated again since then.
    async fn replace(
        &self,
        spec: &PluginHostSpec,
        may_start_workers: bool,
        run: u64,
    ) -> Result<Host, DomainError> {
        loop {
            if let Some(old) = self.host(&spec.plugin_id) {
                self.end_now(&spec.plugin_id, &old).await;
            }
            if let Some(host) = self.start(spec, may_start_workers, run)? {
                return Ok(host);
            }
        }
    }

    /// `None` while the plugin has a host.
    fn start(
        &self,
        spec: &PluginHostSpec,
        may_start_workers: bool,
        run: u64,
    ) -> Result<Option<Host>, DomainError> {
        // Held until the host is in the table: no other activation comes between, and a host that ends at once
        // waits here to be taken out.
        let mut hosts = self.shared.hosts();
        if hosts.activations.get(&spec.plugin_id) != Some(&run) {
            let message = "The plugin was stopped while it started";
            return Err(stopped(&spec.plugin_id, message));
        }
        if hosts.by_plugin.contains_key(&spec.plugin_id) {
            return Ok(None);
        }
        let started = self
            .options
            .launcher
            .spawn(&self.process_spec(spec, may_start_workers));
        let started = started.map_err(|error| {
            let message = "The plugin host could not be started";
            DomainError::new(DomainErrorCode::PluginError, message).with_details([
                ("pluginId", spec.plugin_id.as_str().into()),
                ("reason", error.message.into()),
            ])
        })?;
        let (shared, plugin_id) = (Arc::clone(&self.shared), spec.plugin_id.clone());
        let process = PluginProcess::serve(
            &spec.plugin_id,
            started,
            Imports::Store(Arc::clone(&self.options.store)),
            Box::new(move |event| shared.heard(&plugin_id, run, event)),
        );
        let process = Arc::new(process);
        let host = Host { run, process };
        hosts.by_plugin.insert(spec.plugin_id.clone(), host.clone());
        Ok(Some(host))
    }

    /// Compiles a WebAssembly plugin that is not compiled yet; `None` for another.
    async fn compiled(
        &self,
        spec: &PluginHostSpec,
        purpose: CompileFor,
    ) -> Result<Option<CompiledPlugin>, DomainError> {
        match &self.options.wasm {
            Some(wasm) => wasm.compiled(spec, purpose).await,
            None => Ok(None),
        }
    }

    fn process_spec(&self, spec: &PluginHostSpec, may_start_workers: bool) -> ProcessSpec {
        let options = &self.options;
        let mut args = plugin_args(&spec.plugin_id, &spec.location, &spec.server_entry);
        args.extend(options.owner.as_ref().map(HostOwner::argument));
        let wasm = options.wasm.as_ref().map(|wasm| &wasm.program);
        let node = || Program::Node {
            entry: options.host_entry.clone(),
            runtime_args: options.runtime_args.clone(),
            permissions: Some(plugin_permissions(
                &options.host_read_paths,
                &spec.location,
                may_start_workers,
            )),
        };
        let (program, args) = plugin_program(wasm, &spec.server_entry, args, node);
        ProcessSpec {
            program,
            args,
            env: Vec::new(),
            same_group: false,
        }
    }

    /// Whether the plugin is a trusted built-in whose package is exactly the one recorded at startup.
    async fn may_start_workers(&self, spec: &PluginHostSpec) -> bool {
        let mut trusted = self.options.trusted_worker_plugins.iter();
        let Some(trusted) = trusted.find(|trusted| trusted.plugin_id == spec.plugin_id) else {
            return false;
        };
        let location = PathBuf::from(&spec.location);
        let digest = spawn_blocking(move || plugin_package_digest(&location)).await;
        let is_same = matches!(digest, Ok(Ok(digest)) if digest == trusted.sha256);
        if !is_same {
            let message = "A plugin's package differs from the one shipped with fdash; it gets no worker threads";
            let fields = [("pluginId", spec.plugin_id.as_str().into())];
            self.options.logger.warn(message, fields);
        }
        is_same
    }

    /// Waits for a host asked to stop; SIGTERM, then SIGKILL, each after the grace period.
    async fn escalate(&self, plugin_id: &str, process: &PluginProcess) {
        let grace = self.options.stop_grace;
        if timeout(grace, process.exited()).await.is_ok() {
            return;
        }
        process.kill(KillSignal::Term);
        if timeout(grace, process.exited()).await.is_err() {
            self.end(plugin_id, process).await;
        }
    }

    /// Kills a host and waits until it is gone, but not for ever: one that hangs in the kernel, on a disk
    /// that does not answer, ends only when that does.
    async fn end(&self, plugin_id: &str, process: &PluginProcess) {
        process.kill(KillSignal::Kill);
        if timeout(KILLED_GRACE, process.exited()).await.is_err() {
            let message = "A killed plugin host does not end; going on without it";
            let fields = [
                ("pluginId", plugin_id.into()),
                ("pid", process.pid().into()),
            ];
            self.options.logger.error(message, fields);
        }
    }

    async fn end_now(&self, plugin_id: &str, host: &Host) {
        let _is_known = self.shared.forget(plugin_id, host.run);
        self.end(plugin_id, &host.process).await;
    }
}

fn stopped(plugin_id: &str, message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("pluginId", plugin_id.into()), ("reason", "stopped".into())])
}

/// What a plugin process may do: read fdash's code and the plugin's folder.
pub fn plugin_permissions(
    read_paths: &[String],
    location: &str,
    allow_workers: bool,
) -> ProcessPermissions {
    let own = std::iter::once(location.to_owned());
    ProcessPermissions {
        fs_read: read_paths.iter().cloned().chain(own).collect(),
        allow_workers,
        ..ProcessPermissions::default()
    }
}

/// The arguments a plugin process is started with. A location is text here, as in every spec.
pub fn plugin_args(plugin_id: &str, location: &str, entry: &str) -> Vec<String> {
    let args = plugin_host_args(plugin_id, OsStr::new(location), entry);
    args.iter()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect()
}

#[async_trait]
impl PluginHostPool for ChildPluginHostPool {
    fn on_event(&self, listener: PluginHostListener) {
        let own = self.shared.listener.lock();
        *own.unwrap_or_else(PoisonError::into_inner) = Some(listener);
    }

    async fn prepare(&self, spec: &PluginHostSpec) -> Result<(), DomainError> {
        self.compiled(spec, CompileFor::Later).await.map(drop)
    }

    async fn activate(&self, spec: &PluginHostSpec) -> Result<PluginHelloAnswer, DomainError> {
        let run = self.shared.begin(&spec.plugin_id);
        let has_threads = self.may_start_workers(spec).await;
        let compiled = self.compiled(spec, CompileFor::Use).await?;
        let host = self.replace(spec, has_threads, run).await?;
        if let Some(compiled) = compiled {
            host.process.name_compiled(&compiled);
        }
        let mut hello = self.options.hello.clone();
        if has_threads {
            hello.capabilities.push(WASM_THREADS.to_owned());
        }
        let limit = self.options.handshake_timeout;
        let answer = host.process.handshake(&hello, RunContext::Host, limit);
        let answer = answer.await;
        if let Err(error) = &answer {
            let details = error.details.as_ref();
            let reason = details.and_then(|details| details.get("reason")).cloned();
            let fields = [
                ("pluginId", spec.plugin_id.as_str().into()),
                ("reason", reason.unwrap_or(Json::Null)),
            ];
            let message = "Plugin host handshake failed";
            self.options.logger.warn(message, fields);
            self.end_now(&spec.plugin_id, &host).await;
        }
        answer
    }

    async fn call_export(&self, request: PluginHostCall) -> Result<PluginGuestAnswer, DomainError> {
        let PluginHostCall {
            plugin_id,
            call,
            caller,
            timeout: limit,
        } = request;
        let Some(Host { process, .. }) = self.host(&plugin_id) else {
            return Err(stopped(&plugin_id, "The plugin is not active"));
        };
        process.answer(call, &caller, limit).await
    }

    async fn release(&self, plugin_id: &str) {
        let Some(host) = self.shared.stop(plugin_id) else {
            return;
        };
        let limit = self.options.stop_grace;
        // Whatever the plugin answers, it ends now.
        let _answer = host
            .process
            .notify(LifecycleDeactivateParams {}, limit)
            .await;
        host.process.request_stop();
        self.escalate(plugin_id, &host.process).await;
    }

    async fn memory_usage(&self, plugin_id: &str) -> Option<u64> {
        let pid = self.host(plugin_id)?.process.pid();
        let reading = spawn_blocking(move || fdash_os::process::resident_bytes(pid)).await;
        reading.ok().flatten()
    }

    async fn kill(&self, plugin_id: &str) {
        if let Some(host) = self.shared.stop(plugin_id) {
            self.end(plugin_id, &host.process).await;
        }
    }

    async fn stop_all(&self) {
        let plugins: Vec<String> = {
            let mut hosts = self.shared.hosts();
            hosts.activations.clear();
            hosts.by_plugin.keys().cloned().collect()
        };
        join_all(plugins.iter().map(|plugin| self.release(plugin))).await;
    }
}
