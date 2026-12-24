//! No counterpart: the compiled forms of WebAssembly plugins (ADR-0042). V8 compiles while a plugin runs.

mod files;
mod refusal;

use std::collections::HashMap;
use std::fmt::{self, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{Logger, PluginHostSpec, ProcessLauncher};
use fdash_contracts::CompiledPlugin;
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;
use fdash_os::compiled_plugin::{CacheKey, FileKey};
use sha2::{Digest as _, Sha256};
use tokio::sync::{OnceCell, Semaphore};

use super::compiler_process::compile;
use super::random_bytes::random_bytes;
use super::wasm_program::WasmProgram;
use files::{Checked, Found, empty, look, read, write};
pub(super) use refusal::CompileFailure;
use refusal::Refusal;

/// As wasmtime names such files.
const EXTENSION: &str = "cwasm";
/// How many plugins are compiled at one time: each may take gigabytes, and all processors.
const MAX_COMPILERS: usize = 2;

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
    /// `details.reason: "loadFailed"`, as a plugin whose entry cannot be loaded, or, when it is not the plugin's
    /// fault, with `HOST_UNAVAILABLE`.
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
    compilers: Semaphore,
    /// One for each component that was asked for, so none is compiled twice at a time.
    components: Mutex<HashMap<String, Arc<tokio::sync::Mutex<Component>>>>,
}

/// What is known of a component.
#[derive(Debug, Default)]
struct Component {
    checked: Option<Checked>,
    refusal: Option<Refusal>,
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
            compilers: Semaphore::new(MAX_COMPILERS),
            components: Mutex::default(),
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
        let id = plugin.plugin_id.as_str();
        self.emptied
            .get_or_init(|| empty(self.folder.clone()))
            .await;
        let source = read(plugin).await;
        let source = source.map_err(|why| CompileFailure::Component(why).error(id))?;
        let name = self.name_of(&source);
        let mut component = self.component(&name).lock_owned().await;
        if let Some(refusal) = component.refusal.as_ref().filter(|refusal| refusal.holds()) {
            return Err(refusal.error(id));
        }
        component.refusal = None;
        let made = self.made(id, &name, source, &mut component, purpose).await;
        made.map_err(|failure| {
            let error = failure.error(id);
            component.refusal = Some(Refusal::new(failure));
            error
        })
    }

    /// Finds or makes the file of a component.
    async fn made(
        &self,
        plugin_id: &str,
        name: &str,
        source: Bytes,
        component: &mut Component,
        purpose: CompileFor,
    ) -> Result<CompiledPlugin, CompileFailure> {
        let file = self.folder.join(name);
        let key = self.key.of_file(name);
        let fields = [("pluginId", plugin_id.into())];
        let looked = look(file.clone(), key.clone(), component.checked).await;
        let (found, checked) = looked.map_err(CompileFailure::Machine)?;
        component.checked = checked;
        match found {
            Found::Compiled => {}
            Found::Nothing => self.compile(source, &file, &key, purpose, fields).await?,
            Found::Changed => {
                let message =
                    "A compiled plugin was changed by another program; compiling it again";
                self.logger.warn(message, fields.clone());
                self.compile(source, &file, &key, purpose, fields).await?;
            }
            Found::Unreadable(code) => {
                let message = "A compiled plugin cannot be read; compiling it again";
                let [id] = fields.clone();
                self.logger.warn(message, [id, ("code", code.into())]);
                self.compile(source, &file, &key, purpose, fields).await?;
            }
        }
        Ok(CompiledPlugin {
            file: (&*file.to_string_lossy()).into(),
            key: key.to_hex(),
        })
    }

    async fn compile(
        &self,
        source: Bytes,
        file: &Path,
        key: &FileKey,
        purpose: CompileFor,
        fields: [(&'static str, Json); 1],
    ) -> Result<(), CompileFailure> {
        // It is never closed.
        let _one_of_few = self.compilers.acquire().await;
        let background = purpose == CompileFor::Later;
        let compiled = compile(&*self.launcher, &self.executable, source, background).await?;
        let written = write(file.to_owned(), key.clone(), compiled).await;
        written.map_err(CompileFailure::Machine)?;
        self.logger.info("Compiled a plugin", fields);
        Ok(())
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

    fn component(&self, name: &str) -> Arc<tokio::sync::Mutex<Component>> {
        let components = self.components.lock();
        let mut components = components.unwrap_or_else(PoisonError::into_inner);
        Arc::clone(components.entry(name.to_owned()).or_default())
    }
}
