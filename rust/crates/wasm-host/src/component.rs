//! Counterpart of `loadWasmPlugin` in `apps/plugin-host/src/wasm/wasm-plugin.ts`.

use std::sync::Arc;

use fdash_application::ports::MessageTransport;
use fdash_contracts::RuntimeMethod;
use fdash_contracts::plugin_runtime::{
    ErrorCode, GUEST_METHODS, PLUGIN_RUNTIME_PACKAGE, PLUGIN_RUNTIME_VERSION,
};
use wasmtime::component::types::{ComponentInstance, ComponentItem};
use wasmtime::component::{Accessor, Component, Func, Instance, Val};
use wasmtime::{Engine, Result, Store, ensure, format_err};

use crate::calls::{guest_params, guest_result, method};
use crate::engine::MemoryLimit;
use crate::imports;
use crate::peer::{Answer, GuestCall, Peer, failure};
use crate::pending::{MAX_CALL_BYTES, PendingCalls};
use crate::streams::Streams;

/// `fdash:plugin/kv@0.5.0` for `kv`.
pub(crate) fn instance_name(interface: &str) -> String {
    format!("{PLUGIN_RUNTIME_PACKAGE}/{interface}@{PLUGIN_RUNTIME_VERSION}")
}

/// `kv` for `fdash:plugin/kv@0.5.0`; `None` for another package or version.
pub(crate) fn interface_name(instance: &str) -> Option<&str> {
    let (interface, version) = in_package(instance)?.split_once('@')?;
    (version == PLUGIN_RUNTIME_VERSION).then_some(interface)
}

fn in_package(instance: &str) -> Option<&str> {
    instance
        .strip_prefix(PLUGIN_RUNTIME_PACKAGE)?
        .strip_prefix('/')
}

/// How many calls of a plugin may wait at one time, with everything else wasmtime keeps for them. One more is a trap.
const MAX_CALLS: usize = 10_000;

/// The core, as the plugin reaches it.
#[derive(Debug)]
pub(crate) struct Core {
    pub(crate) peer: Peer,
    pub(crate) streams: Streams,
    pub(crate) pending: PendingCalls,
}

impl Core {
    pub(crate) fn new(link: Arc<dyn MessageTransport>) -> Self {
        Self {
            peer: Peer::new(Arc::clone(&link)),
            streams: Streams::new(link),
            pending: PendingCalls::default(),
        }
    }
}

/// What the store holds for the host functions.
#[derive(Debug)]
pub(crate) struct Data {
    pub(crate) core: Arc<Core>,
    memory: MemoryLimit,
}

#[derive(Debug)]
pub(crate) struct Exports(Vec<(&'static RuntimeMethod, Func)>);

/// A component with its one instance. Its calls run side by side in the store's event loop.
pub(crate) struct Plugin {
    pub(crate) store: Store<Data>,
    pub(crate) exports: Exports,
}

impl Plugin {
    /// Fails with a message for the plugin's author when the component cannot run here.
    pub(crate) async fn start(
        engine: &Engine,
        component: &Component,
        core: Arc<Core>,
        memory_bytes: usize,
    ) -> Result<Self> {
        let linker = imports::link(engine, component)?;
        let interfaces = exported_interfaces(engine, component)?;
        let memory = MemoryLimit::new(memory_bytes);
        let mut store = Store::new(engine, Data { core, memory });
        store.limiter(|data| &mut data.memory);
        store.set_hostcall_fuel(MAX_CALL_BYTES);
        store.set_max_component_handles(MAX_CALLS);
        if let Some(calls) = store.concurrent_resource_table() {
            calls.set_max_capacity(MAX_CALLS);
        }
        let instance = linker.instantiate_async(&mut store, component).await?;
        let mut exports = Vec::new();
        for (name, functions) in &interfaces {
            let interface = interface_name(name).unwrap_or_default();
            for (function, _) in functions.exports(engine) {
                if let Some(method) = method(GUEST_METHODS, interface, function) {
                    exports.push((method, find(&mut store, &instance, name, function)?));
                }
            }
        }
        let exports = Exports(exports);
        Ok(Self { store, exports })
    }
}

/// What the component exports of the runtime interface, which must be this version of it.
fn exported_interfaces(
    engine: &Engine,
    component: &Component,
) -> Result<Vec<(String, ComponentInstance)>> {
    let kind = component.component_type();
    let ours = kind.exports(engine).filter_map(|(name, export)| {
        let ComponentItem::ComponentInstance(functions) = export.ty else {
            return None;
        };
        in_package(name).map(|_| (name.to_owned(), functions))
    });
    let ours: Vec<_> = ours.collect();
    let names: Vec<&str> = ours.iter().map(|(name, _)| name.as_str()).collect();
    let lifecycle = instance_name("lifecycle");
    ensure!(
        names.contains(&lifecycle.as_str())
            && names.iter().all(|name| interface_name(name).is_some()),
        "The component must export {lifecycle} and only interfaces of {PLUGIN_RUNTIME_PACKAGE}@{PLUGIN_RUNTIME_VERSION}; it exports {}",
        if names.is_empty() {
            "none of them".to_owned()
        } else {
            names.join(", ")
        }
    );
    Ok(ours)
}

fn find(
    store: &mut Store<Data>,
    instance: &Instance,
    interface: &str,
    function: &str,
) -> Result<Func> {
    let at = instance.get_export_index(&mut *store, None, interface);
    let at = at.and_then(|at| instance.get_export_index(&mut *store, Some(&at), function));
    at.and_then(|at| instance.get_func(&mut *store, at))
        .ok_or_else(|| format_err!("{interface} lacks {function}"))
}

impl Exports {
    /// Runs one call. An error is a trap: the instance is lost.
    pub(crate) async fn call(&self, store: &Accessor<Data>, call: &GuestCall) -> Result<Answer> {
        let mut exports = self.0.iter();
        let Some((method, function)) = exports.find(|(known, _)| known.name == call.method.name)
        else {
            let message = format!("The plugin does not implement '{}'", call.method.name);
            return Ok(Err(failure(ErrorCode::Unsupported, message)));
        };
        let kind = store.with(|access| function.ty(access));
        let params = match guest_params(method, &kind, &call.params) {
            Ok(params) => params,
            Err(why) => return Ok(Err(failure(ErrorCode::InvalidInput, why))),
        };
        let mut results = vec![Val::Bool(false); kind.results().len()];
        function
            .call_concurrent(store, &params, &mut results)
            .await?;
        Ok(guest_result(method, &results))
    }
}
