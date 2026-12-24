//! Counterpart of `importFunction` and `exportFunction` in `apps/plugin-host/src/wasm/wasm-plugin.ts`: what a
//! call carries, between JSON and the values of the component, by the component's own types.

use fdash_contracts::plugin_runtime::{ErrorCode, PLUGIN_ERROR_SCHEMA, PluginError};
use fdash_contracts::{Contract as _, RuntimeMethod, Schema, Wire as _};
use fdash_json::{Json, JsonObject};
use wasmtime::component::types::ComponentFunc;
use wasmtime::component::{Type, Val};
use wasmtime::{Result, bail, format_err};

use crate::peer::{Answer, failure};
use crate::values::{Converted, camel, field, from_component, to_component};

/// The method that a function of the WIT is on the link.
pub(crate) fn method(
    table: &'static [RuntimeMethod],
    interface: &str,
    function: &str,
) -> Option<&'static RuntimeMethod> {
    let name = format!("{}.{}", camel(interface), camel(function));
    table.iter().find(|method| method.name == name)
}

/// The parameters of a call to the core; absent options are left out.
pub(crate) fn host_params(
    method: &RuntimeMethod,
    kind: &ComponentFunc,
    values: &[Val],
) -> Converted<JsonObject> {
    let named = kind
        .params()
        .zip(values)
        .filter(|(_, value)| !matches!(value, Val::Option(None)));
    let params = named.map(|((name, _), value)| {
        let name = camel(name);
        let value = from_component(value, field(Some(method.params), &name))?;
        Ok((name, value))
    });
    params.collect()
}

/// The core's answer; `schema` is that of the method's result. An error is a trap: the component has other
/// types than the interface.
pub(crate) fn host_result(
    method: &RuntimeMethod,
    schema: &Schema,
    kind: &ComponentFunc,
    answer: Answer,
) -> Result<Val> {
    let Some(Type::Result(outcome)) = kind.results().next() else {
        bail!("{} answers no result", method.name);
    };
    let value = answer.and_then(|json| {
        let value = outcome
            .ok()
            .map(|kind| to_component(&kind, &json, Some(schema)));
        value
            .transpose()
            .map_err(|why| failure(ErrorCode::PluginError, why))
    });
    Ok(Val::Result(match value {
        Ok(value) => Ok(value.map(Box::new)),
        Err(error) => {
            let kind = outcome
                .err()
                .ok_or_else(|| format_err!("{} has no error type", method.name))?;
            let error = to_component(&kind, &error.to_json(), Some(&PLUGIN_ERROR_SCHEMA))
                .map_err(|why| format_err!("{why}"))?;
            Err(Some(Box::new(error)))
        }
    }))
}

/// The parameters of a call to the plugin.
pub(crate) fn guest_params(
    method: &RuntimeMethod,
    kind: &ComponentFunc,
    params: &JsonObject,
) -> Converted<Vec<Val>> {
    let values = kind.params().map(|(wit, kind)| {
        let name = camel(wit);
        let value = params.get(&name).unwrap_or(&Json::Null);
        to_component(&kind, value, field(Some(method.params), &name))
            .map_err(|why| format!("{name}: {why}"))
    });
    values.collect()
}

/// The plugin's answer.
pub(crate) fn guest_result(method: &RuntimeMethod, results: &[Val]) -> Answer {
    let converted = |value: &Option<Box<Val>>, schema| match value {
        None => Ok(Json::Null),
        Some(value) => from_component(value, schema),
    };
    match results.first() {
        Some(Val::Result(Ok(value))) => {
            converted(value, method.result).map_err(|why| failure(ErrorCode::PluginError, why))
        }
        Some(Val::Result(Err(error))) => {
            let error = converted(error, Some(&PLUGIN_ERROR_SCHEMA))
                .ok()
                .and_then(|json| PluginError::parse(json).ok());
            Err(error.unwrap_or_else(|| failure(ErrorCode::PluginError, "The plugin failed")))
        }
        _ => Ok(Json::Null),
    }
}
