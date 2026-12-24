//! What the core offers a component. The component says which function is asynchronous.

use std::pin::Pin;
use std::sync::Arc;

use fdash_contracts::plugin_runtime::{ErrorCode, HOST_METHODS};
use wasmtime::component::types::ComponentItem;
use wasmtime::component::{Accessor, Component, ComponentType, Lift, Linker, Lower, Val};
use wasmtime::{Engine, Result, StoreContextMut, bail, format_err};

use crate::calls::{host_params, host_result, method};
use crate::link::Link;
use crate::messages::failure;
use crate::plugin::{Data, PACKAGE, VERSION};
use crate::wit_error::{Outcome, WitError, wit_error};

type Wait<'a, T> = Pin<Box<dyn Future<Output = Result<T>> + Send + 'a>>;

fn link_of(store: &Accessor<Data>) -> Arc<Link> {
    store.with(|mut access| Arc::clone(&access.get().link))
}

/// One function of `bytes`: its lists are bytes, so it is bound statically, a list being one copy.
fn waits<P, T, F>(
    run: impl Fn(Arc<Link>, P) -> F + Copy + Send + Sync + 'static,
) -> impl Fn(&Accessor<Data>, P) -> Wait<'_, (std::result::Result<T, WitError>,)> + Send + Sync + 'static
where
    P: Send + 'static,
    T: ComponentType + Lift + Lower + Send + 'static,
    F: Future<Output = std::result::Result<T, fdash_contracts::plugin_runtime::PluginError>>
        + Send
        + 'static,
{
    move |store, params| {
        let running = run(link_of(store), params);
        Box::pin(async move { Outcome::Ok((running.await.map_err(wit_error),)) })
    }
}

fn link_bytes(linker: &mut Linker<Data>) -> Result<()> {
    let mut bytes = linker.instance(&format!("{PACKAGE}bytes{VERSION}"))?;
    bytes.func_wrap_concurrent(
        "open",
        waits(|link, (call,): (u32,)| async move { Ok(link.open_stream(call)) }),
    )?;
    bytes.func_wrap_concurrent(
        "read",
        waits(|link, (stream, limit): (u32, u32)| async move {
            let limit = usize::try_from(limit).unwrap_or(usize::MAX);
            link.read(stream, limit).await.map(Vec::from)
        }),
    )?;
    bytes.func_wrap_concurrent(
        "write",
        waits(|link, (stream, data): (u32, Vec<u8>)| async move {
            link.write(stream, data.into()).await
        }),
    )?;
    bytes.func_wrap_concurrent(
        "finish",
        waits(|link, (stream,): (u32,)| async move { link.finish(stream).await }),
    )?;
    bytes.func_wrap("cancel", |store: StoreContextMut<Data>, (id,): (u32,)| {
        store.data().link.cancel(id);
        Ok(())
    })?;
    bytes.func_wrap("abort", |store: StoreContextMut<Data>, (id,): (u32,)| {
        store.data().link.abort(id);
        Ok(())
    })
}

/// Every other import goes to the core as JSON; one without a result does not wait.
fn link_request(
    linker: &mut Linker<Data>,
    interface: &str,
    function: &str,
    waits: bool,
) -> Result<()> {
    let method = method(HOST_METHODS, interface, function).ok_or_else(|| {
        format_err!("The component imports {interface}.{function}, which fdash does not offer")
    })?;
    let mut instance = linker.instance(&format!("{PACKAGE}{interface}{VERSION}"))?;
    match (waits, method.result) {
        (false, None) => instance.func_new(function, move |store, kind, values, _| {
            // It has no answer to fail.
            if let Ok(params) = host_params(method, &kind, values) {
                store.data().link.notify(method.name, &params);
            }
            Ok(())
        }),
        (true, Some(schema)) => {
            instance.func_new_concurrent(function, move |store, kind, values, results| {
                let link = link_of(store);
                Box::pin(async move {
                    let answer = match host_params(method, &kind, values) {
                        Ok(params) => link.request(method, &params).await,
                        Err(why) => Err(failure(ErrorCode::InvalidInput, why)),
                    };
                    let value: Val = host_result(method, schema, &kind, answer)?;
                    if let Some(result) = results.first_mut() {
                        *result = value;
                    }
                    Ok(())
                })
            })
        }
        _ => bail!("{interface}.{function} waits where fdash does not, or the other way round"),
    }
}

/// Links what the component imports; anything else than fdash's interfaces fails.
pub(crate) fn link(engine: &Engine, component: &Component) -> Result<Linker<Data>> {
    let mut linker = Linker::new(engine);
    link_bytes(&mut linker)?;
    for (name, import) in component.component_type().imports(engine) {
        let interface = name
            .strip_prefix(PACKAGE)
            .and_then(|name| name.strip_suffix(VERSION));
        let (Some(interface), ComponentItem::ComponentInstance(functions)) = (interface, import.ty)
        else {
            bail!("The component imports {name}, which fdash does not offer");
        };
        for (function, item) in functions.exports(engine) {
            if let ComponentItem::ComponentFunc(kind) = item.ty
                && interface != "bytes"
            {
                link_request(&mut linker, interface, function, kind.async_())?;
            }
        }
    }
    Ok(linker)
}
