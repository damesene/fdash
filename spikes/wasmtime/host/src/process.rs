//! What the process does: it serves the core over the link and ends at once when the link is gone or the plugin traps.

use std::path::{Path, PathBuf};
use std::{fs, io, process};

use fdash_adapters::process::connect_to_parent;
use wasmtime::Engine;
use wasmtime::component::Component;

#[cfg(feature = "compiler")]
use crate::component_cache::ComponentCache;
use crate::limits::{Limits, engine};
use crate::plugin::serve;

/// The exit code after a trap.
const TRAPPED: i32 = 70;

#[derive(Debug, Default)]
pub struct Launch {
    pub plugin_id: String,
    pub file: PathBuf,
    pub limits: Limits,
    /// Where compiled components are kept; None compiles at every start.
    pub cache: Option<PathBuf>,
}

#[cfg(feature = "compiler")]
fn load(engine: &Engine, file: &Path, cache: Option<&Path>) -> wasmtime::Result<Component> {
    let wasm = fs::read(file)?;
    match cache {
        None => Component::from_binary(engine, &wasm),
        Some(folder) => Ok(ComponentCache::open(folder)?.load(engine, &wasm)?.0),
    }
}

/// Only for the size of such an executable: nothing checks the file here.
#[cfg(not(feature = "compiler"))]
fn load(engine: &Engine, file: &Path, _cache: Option<&Path>) -> wasmtime::Result<Component> {
    // SAFETY: none; see above.
    unsafe { Component::deserialize(engine, fs::read(file)?) }
}

/// Serves the core until the link is gone. Never answers; the process ends as a whole.
pub fn run(launch: &Launch) -> io::Result<()> {
    let (transport, events) = connect_to_parent()?;
    let engine = engine().map_err(io::Error::other)?;
    let load = || load(&engine, &launch.file, launch.cache.as_deref());
    let serving = serve(&engine, load, launch.limits, Box::new(transport), events);
    let runtime = tokio::runtime::Builder::new_current_thread().build()?;
    if let Err(trap) = runtime.block_on(serving) {
        eprintln!(
            "fdash plugin process: the WebAssembly plugin {} trapped: {trap:#}",
            launch.plugin_id
        );
        process::exit(TRAPPED);
    }
    process::exit(0)
}
