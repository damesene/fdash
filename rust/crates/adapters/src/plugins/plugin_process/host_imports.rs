//! Serves what plugin code asks of the core.

use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use fdash_application::plugins::{
    PluginStoreAccess, PluginStoreCaller, PluginStoreRequest, StoreScope,
};
use fdash_contracts::plugin_runtime::{
    ErrorCode, KvScope, PluginError, ScreenNextParams, SourceReadParams,
};
use fdash_domain::PluginId;
use fdash_json::Json;
use tokio::time::timeout;

use super::{Imports, PluginProcess, Shared};
use crate::plugins::host_calls::HostCall;
use crate::plugins::mapping::to_runtime_error;
use crate::plugins::runtime_peer::runtime_error;
use crate::plugins::stream_bytes::pump;

/// The host imports a job serves to the plugin code in its sandbox. The job worker blocks, so each
/// request is served on a thread of its own.
pub trait HostImports: fmt::Debug + Send + Sync {
    /// Answers a request of `plugin`; `unsupported` for one that the job does not serve.
    fn serve(&self, plugin: &PluginProcess, call: HostCall) -> Result<Json, PluginError>;

    /// Hears a notification (`job.progress`), in the order sent. It must not wait.
    fn hear(&self, call: HostCall);
}

pub(super) fn unsupported(method: &str) -> PluginError {
    let message = format!("'{method}' is not available here");
    runtime_error(ErrorCode::Unsupported, message)
}

pub(super) async fn serve(shared: Arc<Shared>, call: HostCall) -> Result<Json, PluginError> {
    if let HostCall::SourceRead(read) = &call {
        return read_source(&shared, read).await;
    }
    if let HostCall::ScreenNext(next) = &call {
        return next_messages(&shared, next).await;
    }
    match &shared.imports {
        Imports::Store(store) => serve_store(&shared, &**store, call).await,
        Imports::Job(imports) => {
            let imports = Arc::clone(imports);
            let plugin = PluginProcess(Arc::clone(&shared));
            let served = tokio::task::spawn_blocking(move || imports.serve(&plugin, call)).await;
            // A panic in the job's code fails the one call.
            served.unwrap_or_else(|error| Err(runtime_error(ErrorCode::IoError, error.to_string())))
        }
    }
}

async fn serve_store(
    shared: &Shared,
    store: &dyn PluginStoreAccess,
    call: HostCall,
) -> Result<Json, PluginError> {
    let method = call.method();
    let caller = call
        .acts_for()
        .and_then(|id| shared.state().callers.get(&id).cloned());
    let request = store_request(call).ok_or_else(|| unsupported(method))?;
    let caller = caller.ok_or_else(|| {
        let message = "The call this request acts for is not running";
        runtime_error(ErrorCode::InvalidInput, message)
    })?;
    let plugin_id = PluginId::parse(&shared.plugin_id).map_err(|error| to_runtime_error(&error))?;
    let caller = PluginStoreCaller {
        plugin_id,
        user_id: caller.identity.id,
        device: caller.device,
    };
    let answer = store.handle(&caller, request).await;
    let answer = answer.map_err(|error| to_runtime_error(&error))?;
    Ok(answer.unwrap_or(Json::Null))
}

/// The `kv` and `settings` imports as plugin store requests; `None` for others.
fn store_request(call: HostCall) -> Option<PluginStoreRequest> {
    let scope = |scope| match scope {
        KvScope::Global => StoreScope::Global,
        KvScope::User => StoreScope::User,
    };
    Some(match call {
        HostCall::KvGet(get) => PluginStoreRequest::KvGet {
            scope: scope(get.scope),
            key: get.key,
        },
        HostCall::KvSet(set) => PluginStoreRequest::KvSet {
            scope: scope(set.scope),
            key: set.key,
            value: set.value,
        },
        HostCall::KvDelete(delete) => PluginStoreRequest::KvDelete {
            scope: scope(delete.scope),
            key: delete.key,
        },
        HostCall::KvList(list) => PluginStoreRequest::KvList {
            scope: scope(list.scope),
            prefix: list.prefix,
        },
        HostCall::SettingsGet(_) => PluginStoreRequest::SettingsGet,
        _ => return None,
    })
}

/// The messages of a screen, as the answer to its running call.
async fn next_messages(shared: &Shared, next: &ScreenNextParams) -> Result<Json, PluginError> {
    let link = shared.state().screens.get(&next.call).cloned();
    let closed = || runtime_error(ErrorCode::Cancelled, "The screen is closed".to_owned());
    let link = link.ok_or_else(closed)?;
    let messages = match next.wait_ms {
        Some(wait) => timeout(Duration::from_millis(wait), link.next())
            .await
            .unwrap_or_else(|_| Some(Vec::new())),
        None => link.next().await,
    };
    messages.map(Json::List).ok_or_else(closed)
}

/// A range of an open mount's source file, on a new stream toward the plugin.
async fn read_source(shared: &Shared, read: &SourceReadParams) -> Result<Json, PluginError> {
    let source = shared.state().mounts.get(&read.mount).cloned();
    let source = source.ok_or_else(|| {
        let message = "This mount is not open in this process";
        runtime_error(ErrorCode::NotFound, message)
    })?;
    let bytes = source.read(read.offset, read.length).await;
    let bytes = bytes.map_err(|error| to_runtime_error(&error))?;
    let stream = shared.process.open_stream();
    let id = stream.id();
    tokio::spawn(pump(bytes, stream));
    Ok(id.into())
}
