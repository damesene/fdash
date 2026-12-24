//! Counterpart of `packages/adapters-node/src/plugins/fork-plugin-host-pool.ts`.

use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::ffi::OsStr;
use std::fmt;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use async_trait::async_trait;
use fdash_application::plugins::PluginStoreAccess;
use fdash_application::ports::{
    KillSignal, Logger, PluginGuestAnswer, PluginHelloAnswer, PluginHostCall, PluginHostEvent,
    PluginHostListener, PluginHostPool, PluginHostSpec, ProcessLauncher, ProcessPermissions,
    ProcessSpec, Program,
};
use fdash_contracts::plugin_host_args;
use fdash_contracts::plugin_runtime::{LifecycleDeactivateParams, RunContext};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;
use futures_util::future::join_all;
use tokio::task::spawn_blocking;
use tokio::time::timeout;

use super::leftover_hosts::HostOwner;
use super::plugin_package_digest;
use super::plugin_process::{Imports, PluginProcess, PluginProcessEvent};
use super::wasm_program::{WasmProgram, plugin_program};
use crate::process::SandboxHello;

/// The capability a host started with `--allow-worker` offers in addition (ADR-0034).
const WASM_THREADS: &str = "wasm.threads";
/// How long a killed host may take to be gone.
const KILLED_GRACE: Duration = Duration::from_secs(3);

#[derive(Debug, Clone)]
pub struct PluginHostPoolOptions {
    pub launcher: Arc<dyn ProcessLauncher>,
    /// The plugin host entry (`apps/plugin-host/dist/main.js`).
    pub host_entry: String,
    /// Runs WebAssembly plugins; without it they run in Node too.
    pub wasm: Option<WasmProgram>,
    /// Extra runtime flags, for example a resolution condition when running from sources.
    pub runtime_args: Vec<String>,
    /// Locations the host's own code needs to read (its app and dependencies).
    pub host_read_paths: Vec<String>,
    /// What the host announces in `hello` (ADR-0020).
    pub hello: SandboxHello,
    pub logger: Arc<dyn Logger>,
    /// Serves the plugins' `kv` and `settings` host imports.
    pub store: Arc<dyn PluginStoreAccess>,
    /// Longest wait for the plugin's answer to `hello`, loading included.
    pub handshake_timeout: Duration,
    /// After `deactivate` and closing the link, how long until SIGTERM, and again until SIGKILL.
    pub stop_grace: Duration,
    /// Built-in plugins whose host may start worker threads (ADR-0034, codec choice: `wasm-vips` is
    /// built with threads). Only an exact match gets `--allow-worker` and the capability
    /// `wasm.threads`; nothing a manifest says grants it.
    pub trusted_worker_plugins: Vec<TrustedWorkerPlugin>,
    /// Told to the hosts, so that a later start finds those this process leaves behind.
    pub owner: Option<HostOwner>,
}

/// A built-in plugin the core lets start worker threads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrustedWorkerPlugin {
    pub plugin_id: String,
    /// [`plugin_package_digest`] of the package fdash shipped, taken at startup from the application
    /// folder.
    pub sha256: String,
}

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

/// What the listeners of the hosts share with the pool.
#[derive(Default)]
struct Shared {
    hosts: Mutex<Hosts>,
    listener: Mutex<Option<PluginHostListener>>,
}

#[derive(Debug, Default)]
struct Hosts {
    /// Tells a host apart from its successor of the same plugin.
    last_run: u64,
    by_plugin: HashMap<String, Host>,
}

#[derive(Debug, Clone)]
struct Host {
    run: u64,
    process: Arc<PluginProcess>,
}

impl fmt::Debug for Shared {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.hosts.fmt(formatter)
    }
}

impl Shared {
    fn hosts(&self) -> MutexGuard<'_, Hosts> {
        self.hosts.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Forgets a host, unless a later one of the same plugin has taken its place.
    fn forget(&self, plugin_id: &str, run: u64) {
        if let Entry::Occupied(host) = self.hosts().by_plugin.entry(plugin_id.to_owned())
            && host.get().run == run
        {
            host.remove();
        }
    }

    fn tell(&self, event: PluginHostEvent) {
        let listener = self.listener.lock();
        let listener = listener.unwrap_or_else(PoisonError::into_inner).clone();
        if let Some(listener) = listener {
            listener(event);
        }
    }

    fn heard(&self, plugin_id: &str, run: u64, event: PluginProcessEvent) {
        let plugin_id = plugin_id.to_owned();
        self.tell(match event {
            PluginProcessEvent::Log { level, message } => PluginHostEvent::Log {
                plugin_id,
                level,
                message,
            },
            PluginProcessEvent::Exited(reason) => {
                self.forget(&plugin_id, run);
                PluginHostEvent::Exited {
                    plugin_ids: vec![plugin_id],
                    reason,
                }
            }
        });
    }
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

    fn start(&self, spec: &PluginHostSpec, may_start_workers: bool) -> Result<Host, DomainError> {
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
        // Held until the host is in the table: one that ends at once waits here to be taken out.
        let mut hosts = self.shared.hosts();
        hosts.last_run += 1;
        let run = hosts.last_run;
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
        Ok(host)
    }

    fn process_spec(&self, spec: &PluginHostSpec, may_start_workers: bool) -> ProcessSpec {
        let options = &self.options;
        let mut args = plugin_args(&spec.plugin_id, &spec.location, &spec.server_entry);
        args.extend(options.owner.as_ref().map(HostOwner::argument));
        let node = || Program::Node {
            entry: options.host_entry.clone(),
            runtime_args: options.runtime_args.clone(),
            permissions: Some(plugin_permissions(
                &options.host_read_paths,
                &spec.location,
                may_start_workers,
            )),
        };
        let (program, args) = plugin_program(options.wasm.as_ref(), &spec.server_entry, args, node);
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
        self.shared.forget(plugin_id, host.run);
        self.end(plugin_id, &host.process).await;
    }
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

    async fn activate(&self, spec: &PluginHostSpec) -> Result<PluginHelloAnswer, DomainError> {
        self.kill(&spec.plugin_id).await;
        let has_threads = self.may_start_workers(spec).await;
        let host = self.start(spec, has_threads)?;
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
            let message = "The plugin is not active";
            return Err(DomainError::new(DomainErrorCode::PluginError, message)
                .with_details([("pluginId", plugin_id.into()), ("reason", "stopped".into())]));
        };
        process.answer(call, &caller, limit).await
    }

    async fn release(&self, plugin_id: &str) {
        let Some(host) = self.shared.hosts().by_plugin.remove(plugin_id) else {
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
        if let Some(host) = self.host(plugin_id) {
            self.end_now(plugin_id, &host).await;
        }
    }

    async fn stop_all(&self) {
        let plugins: Vec<String> = self.shared.hosts().by_plugin.keys().cloned().collect();
        join_all(plugins.iter().map(|plugin| self.release(plugin))).await;
    }
}
