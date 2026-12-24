//! Compiles WebAssembly plugins as the test wants it.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use async_trait::async_trait;
use fdash_adapters::plugins::{CompileFor, PluginCompiler, WasmPlugins, WasmProgram};
use fdash_application::ports::PluginHostSpec;
use fdash_application::testing::Recording;
use fdash_contracts::CompiledPlugin;
use fdash_domain::{DomainError, DomainErrorCode};
use tokio::sync::watch;

pub(crate) const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

#[derive(Debug, Clone)]
pub(crate) struct FakeCompiler {
    pub asked: Recording<(String, CompileFor)>,
    fails: Arc<AtomicBool>,
    is_held: watch::Sender<bool>,
}

impl Default for FakeCompiler {
    fn default() -> Self {
        Self {
            asked: Recording::default(),
            fails: Arc::default(),
            is_held: watch::Sender::new(false),
        }
    }
}

impl FakeCompiler {
    pub(crate) fn failing() -> Self {
        let compiler = Self::default();
        compiler.fails.store(true, Ordering::SeqCst);
        compiler
    }

    /// While it is held, nothing gets compiled.
    pub(crate) fn hold(&self, is_held: bool) {
        self.is_held.send_replace(is_held);
    }

    pub(crate) fn plugins(&self) -> WasmPlugins {
        WasmPlugins {
            program: WasmProgram {
                executable: "/app/fdash".to_owned(),
                max_megabytes: 64,
            },
            compiler: Arc::new(self.clone()),
        }
    }
}

#[async_trait]
impl PluginCompiler for FakeCompiler {
    async fn compiled(
        &self,
        plugin: &PluginHostSpec,
        purpose: CompileFor,
    ) -> Result<CompiledPlugin, DomainError> {
        self.asked.push((plugin.plugin_id.clone(), purpose));
        let mut is_held = self.is_held.subscribe();
        let _open = is_held.wait_for(|is_held| !is_held).await;
        if self.fails.load(Ordering::SeqCst) {
            let error = DomainError::new(DomainErrorCode::PluginError, "It does not compile");
            return Err(error.with_details([("reason", "loadFailed".into())]));
        }
        Ok(CompiledPlugin {
            file: (&*format!("/cache/{}.cwasm", plugin.plugin_id)).into(),
            key: KEY.to_owned(),
        })
    }
}
