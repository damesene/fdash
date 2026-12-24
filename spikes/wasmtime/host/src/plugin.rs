//! A plugin component in wasmtime (ADR-0042): one instance on one thread, its calls side by side. Every call of the
//! core enters wasmtime's event loop as a call of its own, also one the plugin itself caused.

use std::sync::Arc;

use fdash_application::ports::{LinkEvent, LinkEvents, MessageTransport};
use fdash_contracts::plugin_runtime::{ErrorCode, GUEST_METHODS};
use fdash_contracts::{Json, RuntimeMethod};
use futures_util::StreamExt as _;
use futures_util::stream::FuturesUnordered;
use wasmtime::component::types::ComponentItem;
use wasmtime::component::{Accessor, Component, Func, Instance, Val};
use wasmtime::{Engine, Result, Store, bail, format_err};

use crate::calls::{guest_params, guest_result, method};
use crate::imports;
use crate::limits::{Limits, Memory};
use crate::link::Link;
use crate::messages::{Answer, GuestCall, failure};

pub(crate) const PACKAGE: &str = "fdash:plugin/";
pub(crate) const VERSION: &str = "@0.5.0";

pub(crate) struct Data {
    pub(crate) link: Arc<Link>,
    memory: Memory,
}

struct Plugin {
    store: Store<Data>,
    exports: Vec<(&'static RuntimeMethod, Func)>,
}

async fn start(
    engine: &Engine,
    component: &Component,
    link: Arc<Link>,
    limits: Limits,
) -> Result<Plugin> {
    let memory = Memory::new(limits);
    let mut store = Store::new(engine, Data { link, memory });
    store.limiter(|data| &mut data.memory);
    let linker = imports::link(engine, component)?;
    let instance = linker.instantiate_async(&mut store, component).await?;
    let mut exports = Vec::new();
    for (name, export) in component.component_type().exports(engine) {
        let interface = name
            .strip_prefix(PACKAGE)
            .and_then(|name| name.strip_suffix(VERSION));
        let (Some(interface), ComponentItem::ComponentInstance(functions)) = (interface, export.ty)
        else {
            continue;
        };
        for (function, _) in functions.exports(engine) {
            if let Some(method) = method(GUEST_METHODS, interface, function) {
                exports.push((method, find(&mut store, &instance, name, function)?));
            }
        }
    }
    if !exports
        .iter()
        .any(|(method, _)| method.name == "lifecycle.hello")
    {
        bail!("The component must export {PACKAGE}lifecycle{VERSION}");
    }
    Ok(Plugin { store, exports })
}

fn find<T>(
    store: &mut Store<T>,
    instance: &Instance,
    interface: &str,
    function: &str,
) -> Result<Func> {
    let at = instance.get_export_index(&mut *store, None, interface);
    let at = at.and_then(|at| instance.get_export_index(&mut *store, Some(&at), function));
    at.and_then(|at| instance.get_func(&mut *store, at))
        .ok_or_else(|| format_err!("{interface} lacks {function}"))
}

/// Runs one call. An error is a trap: the instance is lost.
async fn call(
    store: &Accessor<Data>,
    exports: &[(&'static RuntimeMethod, Func)],
    call: &GuestCall,
) -> Result<Answer> {
    let Some((method, function)) = exports.iter().find(|(known, _)| known.name == call.method)
    else {
        let message = format!("The plugin does not implement '{}'", call.method);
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

/// Answers calls until the link is gone.
async fn run_calls(
    plugin: Plugin,
    link: &Link,
    first: GuestCall,
    mut events: LinkEvents,
) -> Result<usize> {
    let Plugin { mut store, exports } = plugin;
    let exports = exports.as_slice();
    store
        .run_concurrent(async |store| {
            let run = async |asked: GuestCall| {
                let answer = call(store, exports, &asked).await?;
                if let Some(id) = asked.id {
                    link.answer(id, answer);
                }
                Ok::<(), wasmtime::Error>(())
            };
            let mut running = FuturesUnordered::new();
            running.push(run(first));
            loop {
                tokio::select! {
                    event = events.recv() => match event {
                        Some(LinkEvent::Message(Json::Object(message), _)) => {
                            if let Some(asked) = link.receive(&message) {
                                running.push(run(asked));
                            }
                        }
                        Some(LinkEvent::Stream(stream)) => link.arrived(stream),
                        _ => return Ok::<(), wasmtime::Error>(()),
                    },
                    Some(done) = running.next() => done?,
                }
            }
        })
        .await??;
    Ok(store.data().memory.bytes)
}

/// Serves the core until the link is gone, and says how large the plugin's memory grew. An error is a trap.
pub async fn serve(
    engine: &Engine,
    load: impl FnOnce() -> Result<Component>,
    limits: Limits,
    transport: Box<dyn MessageTransport>,
    mut events: LinkEvents,
) -> Result<usize> {
    let link = Arc::new(Link::new(transport));
    // The first call is `hello`; a plugin that cannot start answers it with the reason.
    let first = loop {
        match events.recv().await {
            Some(LinkEvent::Message(Json::Object(message), _)) => {
                if let Some(first) = link.receive(&message) {
                    break first;
                }
            }
            _ => return Ok(0),
        }
    };
    let plugin = match load() {
        Ok(component) => start(engine, &component, Arc::clone(&link), limits).await,
        Err(error) => Err(error),
    };
    match plugin {
        Ok(plugin) => run_calls(plugin, &link, first, events).await,
        Err(error) => {
            let message = format!("The server entry failed to load: {error:#}");
            if let Some(id) = first.id {
                link.answer(id, Err(failure(ErrorCode::PluginError, message)));
            }
            while !matches!(events.recv().await, None | Some(LinkEvent::Disconnected)) {}
            Ok(0)
        }
    }
}
