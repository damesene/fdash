//! Counterpart of `apps/server/src/plugins/plugin-dependencies.ts`: the adapters of the plugin ports.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use fdash_adapters::plugins::package::{
    FsPluginPackageManager, FsPluginPackageManagerOptions, PLUGIN_PACKAGE_LIMITS,
};
use fdash_adapters::plugins::{
    ChildPluginHostPool, CompiledPlugins, FsPluginAssetReader, FsPluginDiscovery, HostOwner,
    PluginHostPoolOptions, RotatingUrlSigner, TrustedWorkerPlugin, WasmPlugins, WasmProgram,
    kill_leftover_hosts, plugin_package_digest,
};
use fdash_adapters::process::{SandboxHello, WorkerPluginOptions};
use fdash_adapters::server::JsonPluginStateRepository;
use fdash_application::plugins::{
    CrashPolicy, PluginHostLimits, PluginHostOffer, PluginStore, PluginStoreAccess,
};
use fdash_application::ports::{
    Clock, Logger, PluginAssetReader, PluginDiscovery, PluginHostPool, PluginKvStore,
    PluginPackageManager, PluginSettingsRepository, PluginStateRepository, ProcessLauncher,
    UrlSigner,
};
use fdash_contracts::{
    FdashConfig, PLUGIN_CAPABILITIES, PLUGIN_SDK_VERSIONS, WITHDRAWN_PLUGIN_CAPABILITIES,
};
use fdash_wasm_host::compatibility;

/// Capabilities the core grants per process, never to every plugin: `wasm.threads` only to a trusted
/// built-in plugin's host (ADR-0034).
const GRANTED_PER_PROCESS: &[&str] = &["wasm.threads"];
/// The built-in plugin whose host may start worker threads (`wasm-vips`, ADR-0034).
const RENDITIONS_PLUGIN: &str = "renditions";
/// The shortest wait for a host's first answer: loading a plugin takes longer than a call to it.
const SHORTEST_HANDSHAKE: Duration = Duration::from_secs(10);
/// Where compiled WebAssembly plugins stand in the configuration folder. Nothing in it outlives a start.
const COMPILED_PLUGINS: &str = "cache/plugins";
const STOP_GRACE: Duration = Duration::from_secs(2);

/// What the adapters of the plugin ports are made of.
#[derive(Debug)]
pub(super) struct PluginSources<'start> {
    pub(super) config: &'start FdashConfig,
    /// The configuration folder: installed plugins in `plugins/<id>/<version>/`, state in
    /// `plugins/state.json`.
    pub(super) state_dir: &'start Path,
    /// Built-in plugins shipped with fdash.
    pub(super) builtin_dir: &'start Path,
    /// The plugin host entry (`apps/plugin-host/dist/main.js`).
    pub(super) host_entry: String,
    /// This executable, which runs WebAssembly plugins (ADR-0042).
    pub(super) executable: String,
    /// What the host's own code needs to read (the application folder with its dependencies).
    pub(super) host_read_paths: Vec<String>,
    /// Build version announced to plugins in `hello`.
    pub(super) version: String,
    pub(super) launcher: Arc<dyn ProcessLauncher>,
    pub(super) kv: Arc<dyn PluginKvStore>,
    pub(super) settings: Arc<dyn PluginSettingsRepository>,
    pub(super) clock: Arc<dyn Clock>,
    pub(super) logger: Arc<dyn Logger>,
}

/// Plugin ports and what this fdash offers plugins (brief 8, ADR-0020).
#[derive(Debug, Clone)]
pub(super) struct PluginAdapters {
    pub(super) discovery: Arc<dyn PluginDiscovery>,
    pub(super) state: Arc<dyn PluginStateRepository>,
    pub(super) hosts: Arc<dyn PluginHostPool>,
    pub(super) offer: PluginHostOffer,
    pub(super) limits: PluginHostLimits,
    /// Files of plugin pages (brief 8.7).
    pub(super) assets: Arc<dyn PluginAssetReader>,
    /// Signs capability URLs for file content that plugin pages read (C-33).
    pub(super) url_signer: Arc<dyn UrlSigner>,
    /// Installs, upgrades and removes packages (brief 8.4).
    pub(super) packages: Arc<dyn PluginPackageManager>,
    /// Plugin key-value data, deleted with a removal that asks for it.
    pub(super) kv: Arc<dyn PluginKvStore>,
    /// Plugin settings the owner edits (brief 8.8).
    pub(super) settings: Arc<dyn PluginSettingsRepository>,
}

/// The host capabilities this build offers plugins: what a plugin may require (ADR-0020).
fn offer() -> PluginHostOffer {
    let is_withdrawn = |name: &str| {
        let mut withdrawn = WITHDRAWN_PLUGIN_CAPABILITIES.iter();
        withdrawn.any(|(known, _)| *known == name)
    };
    let offered = PLUGIN_CAPABILITIES
        .iter()
        .filter(|name| !GRANTED_PER_PROCESS.contains(name) && !is_withdrawn(name));
    let texts = |names: Vec<&&str>| names.into_iter().map(|name| (*name).to_owned()).collect();
    PluginHostOffer {
        sdk_versions: texts(PLUGIN_SDK_VERSIONS.iter().collect()),
        capabilities: texts(offered.collect()),
    }
}

/// Makes the adapters, and how job workers run plugin tasks: the same plugin process entry as hosts. It
/// blocks: startup code.
pub(super) fn plugin_adapters(sources: PluginSources<'_>) -> (PluginAdapters, WorkerPluginOptions) {
    let PluginSources {
        config,
        state_dir,
        builtin_dir,
        host_entry,
        executable,
        host_read_paths,
        version,
        launcher,
        kv,
        settings,
        clock,
        logger,
    } = sources;
    let offer = offer();
    let hello = SandboxHello {
        host_version: version,
        sdk_versions: offer.sdk_versions.clone(),
        capabilities: offer.capabilities.clone(),
    };
    // Plugin key-value data and settings; only the server writes them (principle 5).
    let store = PluginStore::new(Arc::clone(&kv), Arc::clone(&settings));
    let store: Arc<dyn PluginStoreAccess> = Arc::new(store);
    // A sandbox gets the limit explicitly; it does not inherit its worker's own.
    let heap = config.plugins.max_heap_megabytes;
    let runtime_args = vec![format!("--max-old-space-size={heap}")];
    let call_timeout = Duration::from_secs(config.plugins.call_timeout_seconds);
    let wasm = wasm_plugins(config, state_dir, &executable, &launcher, &logger);
    let tasks = WorkerPluginOptions {
        sandbox_entry: host_entry.clone(),
        wasm: Some(wasm.clone()),
        runtime_args: runtime_args.clone(),
        read_paths: host_read_paths.clone(),
        hello: hello.clone(),
        store: Arc::clone(&store),
    };
    let owner = HostOwner::of_folder(state_dir);
    if let Some(owner) = owner.clone() {
        let programs = vec![host_entry.clone(), executable];
        end_leftover_hosts(owner, programs, Arc::clone(&logger));
    }
    let hosts = ChildPluginHostPool::new(PluginHostPoolOptions {
        launcher,
        host_entry,
        wasm: Some(wasm),
        runtime_args,
        host_read_paths,
        hello,
        logger: Arc::clone(&logger),
        store,
        handshake_timeout: call_timeout.max(SHORTEST_HANDSHAKE),
        stop_grace: STOP_GRACE,
        trusted_worker_plugins: trusted_worker_plugins(builtin_dir),
        owner,
    });
    let installed_dir = state_dir.join("plugins");
    // Installed packages and their staged changes, applied at the next start (brief 8.4).
    let packages = FsPluginPackageManager::new(FsPluginPackageManagerOptions {
        plugins_dir: installed_dir.clone(),
        builtin_dir: builtin_dir.to_owned(),
        data_dir: state_dir.join("plugin-data"),
        offer: offer.clone(),
        clock: Arc::clone(&clock),
        logger: Arc::clone(&logger),
        limits: PLUGIN_PACKAGE_LIMITS,
    });
    let adapters = PluginAdapters {
        discovery: Arc::new(FsPluginDiscovery {
            builtin_dir: builtin_dir.to_owned(),
            installed_dir,
            logger,
        }),
        state: Arc::new(JsonPluginStateRepository::new(state_dir)),
        hosts: Arc::new(hosts),
        limits: PluginHostLimits {
            call_timeout,
            open_timeout: call_timeout,
            render_timeout: Duration::from_secs(config.renditions.render_timeout_seconds),
            idle_ms: i64::try_from(config.plugins.idle_shutdown_minutes)
                .unwrap_or(i64::MAX)
                .saturating_mul(60_000),
            crash_policy: CrashPolicy::default(),
            recycle_above_bytes: Some(
                config
                    .plugins
                    .recycle_above_megabytes
                    .saturating_mul(1024 * 1024),
            ),
        },
        assets: Arc::new(FsPluginAssetReader),
        url_signer: Arc::new(RotatingUrlSigner::new(clock)),
        packages: Arc::new(packages),
        kv,
        settings,
        offer,
    };
    (adapters, tasks)
}

/// What runs WebAssembly plugins, and compiles them into the configuration folder.
fn wasm_plugins(
    config: &FdashConfig,
    state_dir: &Path,
    executable: &str,
    launcher: &Arc<dyn ProcessLauncher>,
    logger: &Arc<dyn Logger>,
) -> WasmPlugins {
    let compiler = CompiledPlugins::new(
        Arc::clone(launcher),
        executable.to_owned(),
        // Where wasmtime does not run no plugin gets compiled, which says why.
        compatibility().unwrap_or_default(),
        state_dir.join(COMPILED_PLUGINS),
        Arc::clone(logger),
    );
    WasmPlugins {
        program: WasmProgram {
            executable: executable.to_owned(),
            max_megabytes: config.plugins.max_wasm_megabytes,
        },
        compiler: Arc::new(compiler),
    }
}

/// Kills the hosts a server that was killed left on this data folder. Nothing waits for it.
fn end_leftover_hosts(owner: HostOwner, programs: Vec<String>, logger: Arc<dyn Logger>) {
    tokio::task::spawn_blocking(move || {
        for pid in kill_leftover_hosts(&owner, &programs) {
            let message = "Killed a plugin host left over from a previous run";
            logger.warn(message, [("pid", pid.into())]);
        }
    });
}

/// The built-in renditions plugin with the digest of its package as shipped in the application folder,
/// taken at startup. The pool computes the digest again at each activation, so a package changed or
/// installed elsewhere under the same id does not match. Empty when the plugin is not there.
fn trusted_worker_plugins(builtin_dir: &Path) -> Vec<TrustedWorkerPlugin> {
    let digest = plugin_package_digest(&builtin_dir.join(RENDITIONS_PLUGIN));
    let trusted = digest.map(|sha256| TrustedWorkerPlugin {
        plugin_id: RENDITIONS_PLUGIN.to_owned(),
        sha256,
    });
    trusted.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::offer;

    #[test]
    fn every_capability_is_offered_but_the_withdrawn_and_those_granted_per_process() {
        let offered = offer().capabilities;
        let is_missing = |name: &&&str| !offered.iter().any(|known| known == **name);
        let missing: Vec<_> = fdash_contracts::PLUGIN_CAPABILITIES
            .iter()
            .filter(is_missing)
            .collect();
        // A new capability of the contract is offered without a change here.
        assert_eq!(missing, [&"frame.v1", &"wasm.threads"]);
        for name in ["renditions", "frame.v2", "columns", "forms"] {
            assert!(offered.iter().any(|known| known == name), "{name}");
        }
    }
}
