//! The compiled WebAssembly plugins of a job (ADR-0042).

use std::collections::HashMap;

use fdash_application::ports::{PlanPluginsLaunch, PluginHostSpec, WorkerStartRequest};
use fdash_contracts::CompiledPlugin;
use fdash_domain::DomainError;
use futures_util::future::try_join_all;

use crate::plugins::{CompileFor, WasmPlugins};

/// Those a job needs, by plugin id.
pub(super) type CompiledForms = HashMap<String, CompiledPlugin>;

/// The WebAssembly plugins of a job, which have to be compiled before its worker starts: the worker itself
/// has no place to keep them.
#[derive(Debug)]
pub(super) struct Uncompiled {
    plugins: Vec<PluginHostSpec>,
    wasm: WasmPlugins,
}

impl Uncompiled {
    /// `None` when the job has none.
    pub(super) fn of(request: &WorkerStartRequest, wasm: Option<&WasmPlugins>) -> Option<Self> {
        let task = request.plugin_task.iter().map(|task| &task.plugin);
        let download = request.download.iter().map(|download| &download.plugins);
        let launches = request.plan_plugins.iter().chain(download);
        let of_plans = launches.flat_map(|launch| launch.plugins.iter().map(|it| &it.plugin));
        Self::among(task.chain(of_plans), wasm)
    }

    /// Those that open the archives a scan reads from.
    pub(super) fn of_mounts(
        launch: Option<&PlanPluginsLaunch>,
        wasm: Option<&WasmPlugins>,
    ) -> Option<Self> {
        let plugins = launch.into_iter().flat_map(|launch| &launch.plugins);
        Self::among(plugins.map(|it| &it.plugin), wasm)
    }

    fn among<'plugin>(
        plugins: impl Iterator<Item = &'plugin PluginHostSpec>,
        wasm: Option<&WasmPlugins>,
    ) -> Option<Self> {
        let wasm = wasm?.clone();
        let plugins = plugins.filter(|plugin| WasmPlugins::run(plugin));
        let plugins: Vec<_> = plugins.cloned().collect();
        (!plugins.is_empty()).then_some(Self { plugins, wasm })
    }

    pub(super) async fn compiled(self) -> Result<CompiledForms, DomainError> {
        let forms = self.plugins.iter().map(async |plugin| {
            let form = self.wasm.compiler.compiled(plugin, CompileFor::Use).await?;
            Ok((plugin.plugin_id.clone(), form))
        });
        Ok(try_join_all(forms).await?.into_iter().collect())
    }
}
