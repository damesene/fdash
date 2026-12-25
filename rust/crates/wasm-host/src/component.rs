//! Loads the component of a plugin and connects its imports and exports.

use std::sync::Arc;

use fdash_application::plugins::{ComponentApi, ComponentInterfaces};
use fdash_application::ports::MessageTransport;
use fdash_contracts::RuntimeMethod;
use fdash_contracts::plugin_runtime::{ErrorCode, GUEST_METHODS};
use wasmtime::component::types::ComponentItem;
use wasmtime::component::{Accessor, Component, Func, Instance, Val};
use wasmtime::{Engine, Result, Store, bail, format_err};

use crate::calls::{guest_params, guest_result, method};
use crate::engine::MemoryLimit;
use crate::imports;
use crate::peer::{Answer, GuestCall, Peer, failure};
use crate::pending::{MAX_CALL_BYTES, PendingCalls};
use crate::streams::Streams;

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
        api: ComponentApi<'_>,
        memory_bytes: usize,
    ) -> Result<Self> {
        if let Some(problem) = api.problem(&interfaces(engine, component)) {
            bail!(problem);
        }
        let linker = imports::link(engine, component, api)?;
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
        for (name, export) in component.component_type().exports(engine) {
            let (Some(interface), ComponentItem::ComponentInstance(functions)) =
                (api.interface(name), export.ty)
            else {
                continue;
            };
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

fn interfaces(engine: &Engine, component: &Component) -> ComponentInterfaces {
    let kind = component.component_type();
    ComponentInterfaces {
        imports: kind
            .imports(engine)
            .map(|(name, _)| name.to_owned())
            .collect(),
        exports: kind
            .exports(engine)
            .map(|(name, _)| name.to_owned())
            .collect(),
    }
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
