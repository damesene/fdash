//! Counterpart of `componentImports` in `apps/plugin-host/src/wasm/wasm-plugin.ts`: what the core offers a
//! component.

use std::pin::Pin;
use std::sync::Arc;

use fdash_contracts::plugin_runtime::{ErrorCode, HOST_METHODS, PluginError};
use fdash_contracts::{PLUGIN_RPC_STREAM, RuntimeMethod};
use fdash_json::Json;
use wasmtime::component::types::ComponentItem;
use wasmtime::component::{
    Accessor, Component, ComponentType, Lift, Linker, LinkerInstance, Lower,
};
use wasmtime::{Engine, Result, StoreContextMut, bail, ensure};

use crate::calls::{host_params, host_result, method};
use crate::component::{Core, Data, instance_name, interface_name};
use crate::peer::failure;
use crate::pending::weight;
use crate::wit_error::WitError;

type Wait<'a, T> = Pin<Box<dyn Future<Output = Result<T>> + Send + 'a>>;
type Outcome<T> = (std::result::Result<T, WitError>,);

fn core_of(store: &Accessor<Data>) -> Arc<Core> {
    store.with(|mut access| Arc::clone(&access.get().core))
}

/// A plugin that says more than the core can read loses its instance: its messages wait in this process.
fn check_flood(core: &Core) -> Result<()> {
    ensure!(
        !core.peer.is_flooded(),
        "the plugin sends messages faster than fdash reads them"
    );
    Ok(())
}

/// A function of `bytes` that the plugin waits for. `size` is what its parameters take.
fn waits<P, T, F>(
    size: fn(&P) -> usize,
    run: impl Fn(Arc<Core>, P) -> F + Copy + Send + Sync + 'static,
) -> impl Fn(&Accessor<Data>, P) -> Wait<'_, Outcome<T>> + Send + Sync + 'static
where
    P: Send + 'static,
    T: ComponentType + Lift + Lower + Send + 'static,
    F: Future<Output = std::result::Result<T, PluginError>> + Send + 'static,
{
    move |store, params| {
        let core = core_of(store);
        Box::pin(async move {
            check_flood(&core)?;
            let _counted = core.pending.count(size(&params))?;
            Ok((run(Arc::clone(&core), params).await.map_err(WitError::from),))
        })
    }
}

/// `bytes` is bound statically, so that a piece is one copy: as a dynamic value every byte would be a value of
/// its own.
fn link_bytes(mut bytes: LinkerInstance<'_, Data>) -> Result<()> {
    bytes.func_wrap_concurrent(
        "open",
        waits(
            |_| 0,
            |core, (call,): (u32,)| async move {
                let stream = core.streams.open()?;
                let params = [("call", call), ("stream", stream)];
                let params = params.map(|(name, value)| (name, Json::from(value)));
                core.peer
                    .notify(PLUGIN_RPC_STREAM, params.into_iter().collect());
                Ok(stream)
            },
        ),
    )?;
    bytes.func_wrap_concurrent(
        "read",
        waits(
            |_| 0,
            |core, (stream, limit): (u32, u32)| async move {
                let limit = usize::try_from(limit).unwrap_or(usize::MAX);
                core.streams.read(stream, limit).await.map(Vec::from)
            },
        ),
    )?;
    bytes.func_wrap_concurrent(
        "write",
        waits(
            |(_, data): &(u32, Vec<u8>)| data.len(),
            |core, (stream, data): (u32, Vec<u8>)| async move {
                core.streams.write(stream, data.into()).await
            },
        ),
    )?;
    bytes.func_wrap_concurrent(
        "finish",
        waits(
            |_| 0,
            |core, (stream,): (u32,)| async move { core.streams.finish(stream).await },
        ),
    )?;
    bytes.func_wrap(
        "cancel",
        |store: StoreContextMut<'_, Data>, (id,): (u32,)| {
            store.data().core.streams.cancel(id);
            Ok(())
        },
    )?;
    bytes.func_wrap(
        "abort",
        |store: StoreContextMut<'_, Data>, (id,): (u32,)| {
            store.data().core.streams.abort(id);
            Ok(())
        },
    )
}

/// Every other function goes to the core as JSON; one without a result does not wait.
fn link_method(
    linker: &mut LinkerInstance<'_, Data>,
    function: &str,
    method: &'static RuntimeMethod,
) -> Result<()> {
    let Some(schema) = method.result else {
        return linker.func_new(function, move |store, kind, values, _| {
            let core = &store.data().core;
            check_flood(core)?;
            // It has no answer to fail.
            if let Ok(params) = host_params(method, &kind, values) {
                core.peer.notify(method.name, params);
            }
            Ok(())
        });
    };
    linker.func_new_concurrent(function, move |store, kind, values, results| {
        let core = core_of(store);
        Box::pin(async move {
            check_flood(&core)?;
            let _counted = core.pending.count(weight(values))?;
            let answer = match host_params(method, &kind, values) {
                Ok(params) => core.peer.request(method, params).await,
                Err(why) => Err(failure(ErrorCode::InvalidInput, why)),
            };
            let value = host_result(method, schema, &kind, answer)?;
            if let Some(result) = results.first_mut() {
                *result = value;
            }
            Ok(())
        })
    })
}

/// Links what the component imports; anything but fdash's interfaces fails.
pub(crate) fn link(engine: &Engine, component: &Component) -> Result<Linker<Data>> {
    let kind = component.component_type();
    let names = kind.imports(engine).map(|(name, _)| name);
    let foreign: Vec<&str> = names
        .filter(|name| interface_name(name).is_none())
        .collect();
    ensure!(
        foreign.is_empty(),
        "The component imports interfaces fdash does not offer: {} (build for wasm32-unknown-unknown, without WASI)",
        foreign.join(", ")
    );
    let mut linker = Linker::new(engine);
    link_bytes(linker.instance(&instance_name("bytes"))?)?;
    for (name, import) in kind.imports(engine) {
        let interface = interface_name(name).unwrap_or_default();
        let ComponentItem::ComponentInstance(functions) = import.ty else {
            bail!("The component imports {name}, which is not an interface");
        };
        if interface == "bytes" {
            continue;
        }
        let mut offered = linker.instance(name)?;
        for (function, item) in functions.exports(engine) {
            let ComponentItem::ComponentFunc(kind) = item.ty else {
                continue;
            };
            let Some(method) = method(HOST_METHODS, interface, function) else {
                bail!("The component imports {interface}.{function}, which fdash does not offer");
            };
            ensure!(
                kind.async_() == method.result.is_some(),
                "The component was built from another form of the interface: {interface}.{function} waits on one side only"
            );
            link_method(&mut offered, function, method)?;
        }
    }
    Ok(linker)
}
