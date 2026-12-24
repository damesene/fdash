//! No counterpart: the compiled forms of WebAssembly plugins (ADR-0042). V8 compiles while a plugin runs.

use std::collections::HashMap;
use std::fmt::{self, Write as _};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{Logger, PluginHostSpec, ProcessLauncher};
use fdash_contracts::CompiledPlugin;
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_os::compiled_plugin::{CacheKey, FileKey};
use sha2::{Digest as _, Sha256};
use tokio::sync::OnceCell;

use super::compiler_process::compile;
use super::random_bytes::random_bytes;
use super::wasm_program::{WasmProgram, entry_file};
use crate::server::StateFile;
use crate::system::{error_code, run_blocking};

/// As wasmtime names such files.
const EXTENSION: &str = "cwasm";

/// Who waits for a compiled plugin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CompileFor {
    /// A call or a job.
    Use,
    /// Nobody yet: other programs on the machine come first.
    Later,
}

/// Compiles WebAssembly plugins for this machine.
#[async_trait]
pub trait PluginCompiler: fmt::Debug + Send + Sync {
    /// The compiled form of the plugin's entry, made now unless it is there. Fails with `PLUGIN_ERROR` and
    /// `details.reason: "loadFailed"`, as a plugin whose entry cannot be loaded.
    async fn compiled(
        &self,
        plugin: &PluginHostSpec,
        purpose: CompileFor,
    ) -> Result<CompiledPlugin, DomainError>;
}

/// What runs WebAssembly plugins, with what compiles them.
#[derive(Debug, Clone)]
pub struct WasmPlugins {
    pub program: WasmProgram,
    pub compiler: Arc<dyn PluginCompiler>,
}

impl WasmPlugins {
    /// Whether the plugin is one of them.
    pub(crate) fn run(plugin: &PluginHostSpec) -> bool {
        WasmProgram::runs(&plugin.server_entry)
    }

    /// The compiled form of a plugin that needs one.
    pub(crate) async fn compiled(
        &self,
        plugin: &PluginHostSpec,
        purpose: CompileFor,
    ) -> Result<Option<CompiledPlugin>, DomainError> {
        if !Self::run(plugin) {
            return Ok(None);
        }
        self.compiler.compiled(plugin, purpose).await.map(Some)
    }
}

/// Keeps compiled plugins as files in a folder of its own, one for each component, whatever plugin it is of.
/// Each is compiled once in a run of the server: the key that proves who wrote a file lives only in this
/// process, so the files of an earlier run are of no use and are removed at the first call.
#[derive(Debug, Clone)]
pub struct CompiledPlugins(Arc<Shared>);

#[derive(Debug)]
struct Shared {
    launcher: Arc<dyn ProcessLauncher>,
    /// The executable of this core.
    executable: String,
    compatibility: Vec<u8>,
    folder: PathBuf,
    logger: Arc<dyn Logger>,
    key: CacheKey,
    emptied: OnceCell<()>,
    /// One for each component that was asked for, so none is compiled twice at a time.
    turns: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

/// What stands under the name of a component.
enum Found {
    Nothing,
    Compiled,
    /// Not what this process wrote.
    Changed,
}

impl CompiledPlugins {
    /// `folder` holds nothing else: it is emptied. `compatibility` tells one compiler and its settings from
    /// another, whose files have other names.
    pub fn new(
        launcher: Arc<dyn ProcessLauncher>,
        executable: String,
        compatibility: Vec<u8>,
        folder: PathBuf,
        logger: Arc<dyn Logger>,
    ) -> Self {
        Self(Arc::new(Shared {
            launcher,
            executable,
            compatibility,
            folder,
            logger,
            key: CacheKey::new(random_bytes()),
            emptied: OnceCell::new(),
            turns: Mutex::default(),
        }))
    }
}

#[async_trait]
impl PluginCompiler for CompiledPlugins {
    async fn compiled(
        &self,
        plugin: &PluginHostSpec,
        purpose: CompileFor,
    ) -> Result<CompiledPlugin, DomainError> {
        let (shared, plugin) = (Arc::clone(&self.0), plugin.clone());
        // A task of its own: what began is finished and kept, even when the caller goes away.
        let work = tokio::spawn(async move { shared.compiled(&plugin, purpose).await });
        work.await.unwrap_or_else(|_| {
            let message = "The plugin was not compiled: fdash is shutting down";
            Err(DomainError::new(DomainErrorCode::Cancelled, message))
        })
    }
}

impl Shared {
    async fn compiled(
        &self,
        plugin: &PluginHostSpec,
        purpose: CompileFor,
    ) -> Result<CompiledPlugin, DomainError> {
        let failed = |why: String| not_loaded(&plugin.plugin_id, &why);
        self.emptied.get_or_init(|| self.empty()).await;
        let component = read(plugin).await.map_err(failed)?;
        let name = self.name_of(&component);
        let _turn = self.turn(&name).lock_owned().await;
        let file = self.folder.join(&name);
        let key = self.key.of_file(&name);
        let fields = [("pluginId", plugin.plugin_id.as_str().into())];
        let found = look(file.clone(), key.clone()).await.map_err(failed)?;
        if !matches!(found, Found::Compiled) {
            if matches!(found, Found::Changed) {
                let message =
                    "A compiled plugin was changed by another program; compiling it again";
                self.logger.warn(message, fields.clone());
            }
            let background = purpose == CompileFor::Later;
            let compiled = compile(&*self.launcher, &self.executable, component, background);
            let compiled = compiled.await.map_err(failed)?;
            let written = write(file.clone(), key.clone(), compiled).await;
            written.map_err(failed)?;
            self.logger.info("Compiled a plugin", fields);
        }
        Ok(CompiledPlugin {
            file: (&*file.to_string_lossy()).into(),
            key: key.to_hex(),
        })
    }

    fn name_of(&self, component: &[u8]) -> String {
        let mut name = Sha256::new();
        name.update(Sha256::digest(component));
        name.update(&self.compatibility);
        let mut text = String::new();
        for byte in name.finalize() {
            // Writing to a string never fails.
            let _written = write!(text, "{byte:02x}");
        }
        format!("{text}.{EXTENSION}")
    }

    fn turn(&self, name: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut turns = self.turns.lock().unwrap_or_else(PoisonError::into_inner);
        Arc::clone(turns.entry(name.to_owned()).or_default())
    }

    /// A file that cannot be removed takes only space: without this run's key nothing loads it.
    async fn empty(&self) {
        let folder = self.folder.clone();
        let emptied = run_blocking(move || {
            remove_files(&folder);
            Ok(())
        });
        drop(emptied.await);
    }
}

fn not_loaded(plugin_id: &str, why: &str) -> DomainError {
    let message = format!("The server entry failed to load: {why}");
    DomainError::new(DomainErrorCode::PluginError, message).with_details([
        ("pluginId", plugin_id.into()),
        ("reason", "loadFailed".into()),
    ])
}

/// Runs file work on a thread for it. Its errors are texts.
async fn on_disk<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let done = run_blocking(move || Ok(work())).await;
    done.map_err(|error| error.message)?
}

#[expect(clippy::disallowed_methods, reason = "runs in run_blocking")]
async fn read(plugin: &PluginHostSpec) -> Result<Bytes, String> {
    let file = entry_file(&plugin.location, &plugin.server_entry);
    on_disk(move || match std::fs::read(file) {
        Ok(component) => Ok(component.into()),
        Err(error) => Err(format!("its file cannot be read ({})", error_code(&error))),
    })
    .await
}

#[expect(clippy::disallowed_methods, reason = "runs in run_blocking")]
async fn look(file: PathBuf, key: FileKey) -> Result<Found, String> {
    on_disk(move || {
        Ok(match std::fs::read(file) {
            Ok(bytes) if key.open(&bytes).is_some() => Found::Compiled,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Found::Nothing,
            Ok(_) | Err(_) => Found::Changed,
        })
    })
    .await
}

async fn write(file: PathBuf, key: FileKey, compiled: Vec<u8>) -> Result<(), String> {
    on_disk(move || {
        let sealed = [&key.seal(&compiled)[..], &compiled].concat();
        let written = StateFile::new(file).replace(&sealed);
        written.map_err(|error| {
            let code = error_code(&error);
            format!("its compiled form cannot be written ({code})")
        })
    })
    .await
}

#[expect(clippy::disallowed_methods, reason = "runs in run_blocking")]
fn remove_files(folder: &std::path::Path) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let _kept = std::fs::remove_file(entry.path());
    }
}
