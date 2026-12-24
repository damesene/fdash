//! Counterpart of `packages/job-runtime/src/plugin-task/store-requests.ts`.

use fdash_adapters::plugins::{HostCall, runtime_error};
use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use fdash_contracts::{
    Json, PluginStoreRequest, PluginStoreRequestKvDelete, PluginStoreRequestKvGet,
    PluginStoreRequestKvList, PluginStoreRequestKvSet, WorkerToSupervisor,
    WorkerToSupervisorStoreRequest,
};

use crate::worker_runtime::JobContext;

/// Serves a plugin task's `kv` and `settings` imports: the server answers them (the only writer,
/// principle 5). `unsupported` for any other import.
pub(super) fn serve_store(call: HostCall, context: &JobContext) -> Result<Json, PluginError> {
    let method = call.method();
    let request = store_request(call).ok_or_else(|| {
        let message = format!("'{method}' is not available in a task");
        runtime_error(ErrorCode::Unsupported, message)
    })?;
    let answer = context.store().ask(|request_id| {
        let message = WorkerToSupervisorStoreRequest {
            request_id,
            request,
        };
        let message = WorkerToSupervisor::StoreRequest(message);
        context.outbox().send(&message);
    });
    let ended = || runtime_error(ErrorCode::Cancelled, "The task ended");
    let answer = answer.ok_or_else(ended)?;
    match answer.error {
        None => Ok(answer.result.unwrap_or(Json::Null)),
        Some(error) => {
            let code = ErrorCode::from_text(&error.code.to_string_lossy());
            let code = code.unwrap_or(ErrorCode::PluginError);
            Err(runtime_error(code, error.message))
        }
    }
}

fn store_request(call: HostCall) -> Option<PluginStoreRequest> {
    Some(match call {
        HostCall::KvGet(get) => PluginStoreRequest::KvGet(PluginStoreRequestKvGet {
            scope: get.scope,
            key: get.key,
        }),
        HostCall::KvSet(set) => PluginStoreRequest::KvSet(PluginStoreRequestKvSet {
            scope: set.scope,
            key: set.key,
            value: set.value,
        }),
        HostCall::KvDelete(delete) => PluginStoreRequest::KvDelete(PluginStoreRequestKvDelete {
            scope: delete.scope,
            key: delete.key,
        }),
        HostCall::KvList(list) => PluginStoreRequest::KvList(PluginStoreRequestKvList {
            scope: list.scope,
            prefix: list.prefix,
        }),
        HostCall::SettingsGet(_) => PluginStoreRequest::SettingsGet,
        _ => return None,
    })
}
