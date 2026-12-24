//! Counterpart of `packages/adapters-node/src/process/plugin-task-wire.ts` and of the job in
//! `download-wire.ts`: the supervisor's side of plugin code in jobs (ADR-0013, ADR-0024, ADR-0033).

use std::sync::Arc;

use fdash_application::plugins::{
    PluginStoreCaller, PluginStoreRequest, PluginTaskOutput, StoreScope,
};
use fdash_application::ports::{
    DownloadLaunch, Held, ManagedProcess, PlanPlugin, PlanPluginsLaunch, PluginHostSpec,
    PluginTaskLaunch, StepOutput,
};
use fdash_contracts::plugin_runtime::KvScope;
use fdash_contracts::{
    self as dto, SupervisorToWorker, SupervisorToWorkerStoreResult,
    SupervisorToWorkerStoreResultError, Wire as _, WorkerJob, WorkerJobDownload,
    WorkerJobDownloadOperation, WorkerJobPluginTask, WorkerJobPluginTaskTask, WorkerPluginCode,
    WorkerPluginCodeOperationOutputsValue, WorkerPluginSandbox, WorkerPluginSandboxWasm,
    WorkerRoot, WorkerToSupervisorStoreRequest,
};
use fdash_core_api::wire::{to_path_dto, to_segment_dto};
use fdash_domain::{DomainError, DomainErrorCode, Job, JobTask, PluginId};
use fdash_json::{Json, WireText};

use super::compiled_forms::CompiledForms;
use super::options::WorkerPluginOptions;
use crate::plugins::mapping::{
    from_runtime_plan, from_runtime_report, to_runtime_caller, to_runtime_error,
};

/// The generator makes a type of the same three fields for each kind of job.
macro_rules! hello {
    ($type:ident, $options:expr) => {
        dto::$type {
            host_version: $options.hello.host_version.as_str().into(),
            sdk_versions: texts(&$options.hello.sdk_versions),
            capabilities: texts(&$options.hello.capabilities),
        }
    };
}
pub(super) use hello;

pub(super) fn texts(texts: &[String]) -> Vec<WireText> {
    texts.iter().map(|text| text.as_str().into()).collect()
}

pub(super) fn sandbox(options: &WorkerPluginOptions) -> WorkerPluginSandbox {
    WorkerPluginSandbox {
        entry: options.sandbox_entry.as_str().into(),
        runtime_args: texts(&options.runtime_args),
        read_paths: texts(&options.read_paths),
        wasm: options.wasm.as_ref().map(|wasm| WorkerPluginSandboxWasm {
            executable: wasm.program.executable.as_str().into(),
            max_megabytes: wasm.program.max_megabytes,
        }),
    }
}

/// The code of the plugins that a job's mounts and plugin operations need.
pub(super) fn plugin_code(
    launch: &PlanPluginsLaunch,
    compiled: &CompiledForms,
) -> Vec<WorkerPluginCode> {
    let code = |plugin: &PlanPlugin| {
        let outputs = plugin.operation_outputs.iter();
        let outputs = outputs.map(|(id, output)| (id.as_str(), output_kind(*output)));
        let providers = plugin.providers.iter();
        WorkerPluginCode {
            operation_outputs: Some(outputs.collect()),
            providers: Some(providers.map(|id| id.as_str().into()).collect()),
            ..code_of(&plugin.plugin, compiled)
        }
    };
    launch.plugins.iter().map(code).collect()
}

fn code_of(plugin: &PluginHostSpec, compiled: &CompiledForms) -> WorkerPluginCode {
    WorkerPluginCode {
        id: plugin.plugin_id.as_str().into(),
        version: plugin.version.as_str().into(),
        directory: plugin.location.as_str().into(),
        server_entry: plugin.server_entry.as_str().into(),
        operation_outputs: None,
        providers: None,
        compiled: compiled.get(&plugin.plugin_id).cloned(),
    }
}

fn output_kind(output: StepOutput) -> WorkerPluginCodeOperationOutputsValue {
    match output {
        StepOutput::File => WorkerPluginCodeOperationOutputsValue::File,
        StepOutput::Directory => WorkerPluginCodeOperationOutputsValue::Directory,
        StepOutput::Download => WorkerPluginCodeOperationOutputsValue::Download,
    }
}

pub(super) fn task_job(
    job: &Job,
    task: &JobTask,
    launch: &PluginTaskLaunch,
    roots: Vec<WorkerRoot>,
    options: &WorkerPluginOptions,
    compiled: &CompiledForms,
) -> WorkerJob {
    WorkerJob::PluginTask(WorkerJobPluginTask {
        id: job.id.to_string(),
        attempt: job.attempt,
        task: WorkerJobPluginTaskTask {
            plugin_id: task.plugin_id.as_str().into(),
            task_name: task.task_name.as_str().into(),
            input: task.input.clone(),
        },
        plugin: code_of(&launch.plugin, compiled),
        caller: to_runtime_caller(&launch.caller),
        roots,
        network: texts(&launch.network),
        sandbox: sandbox(options),
        hello: hello!(WorkerJobPluginTaskHello, options),
    })
}

pub(super) fn download_job(
    job: &Job,
    launch: &DownloadLaunch,
    roots: Vec<WorkerRoot>,
    options: &WorkerPluginOptions,
    compiled: &CompiledForms,
) -> WorkerJob {
    let run = &launch.run;
    WorkerJob::Download(WorkerJobDownload {
        id: job.id.to_string(),
        attempt: job.attempt,
        operation: WorkerJobDownloadOperation {
            plugin_id: run.plugin_id.as_str().into(),
            operation_id: run.operation_id.as_str().into(),
            inputs: run.sources.iter().map(to_path_dto).collect(),
        },
        file_name: to_segment_dto(&run.file_name),
        roots,
        plugins: plugin_code(&launch.plugins, compiled),
        sandbox: sandbox(options),
        hello: hello!(WorkerJobDownloadHello, options),
        caller: to_runtime_caller(&launch.plugins.caller),
    })
}

/// Serves a task's `kv` and `settings` request for the job's owner (ADR-0020); only the server writes
/// them (principle 5). The answer is sent when the store answers, unless the worker has ended.
pub(super) fn serve_store_request(
    job: &Job,
    message: WorkerToSupervisorStoreRequest,
    held: Held,
    options: Option<&WorkerPluginOptions>,
    process: Arc<dyn ManagedProcess>,
) -> Result<(), DomainError> {
    let (Some(task), Some(options)) = (&job.task, options) else {
        let message = "Plugin data requests in a job without a plugin task";
        return Err(DomainError::new(DomainErrorCode::ProtocolError, message));
    };
    let caller = PluginStoreCaller {
        plugin_id: PluginId::parse(&task.plugin_id)?,
        user_id: job.owner_id.clone(),
    };
    let store = Arc::clone(&options.store);
    tokio::spawn(async move {
        let answer = store.handle(&caller, store_request(message.request)).await;
        let (result, error) = match answer {
            Ok(value) => (Some(value.unwrap_or(Json::Null)), None),
            Err(error) => (None, Some(store_error(&error))),
        };
        let answer = SupervisorToWorker::StoreResult(SupervisorToWorkerStoreResult {
            request_id: message.request_id,
            result,
            error,
        });
        process.send(answer.to_json_text());
        drop(held);
    });
    Ok(())
}

fn store_error(error: &DomainError) -> SupervisorToWorkerStoreResultError {
    let error = to_runtime_error(error);
    SupervisorToWorkerStoreResultError {
        code: error.code.as_str().into(),
        message: error.message,
    }
}

fn store_request(request: dto::PluginStoreRequest) -> PluginStoreRequest {
    use dto::PluginStoreRequest as Dto;
    match request {
        Dto::KvGet(get) => PluginStoreRequest::KvGet {
            scope: store_scope(get.scope),
            key: get.key,
        },
        Dto::KvSet(set) => PluginStoreRequest::KvSet {
            scope: store_scope(set.scope),
            key: set.key,
            value: set.value,
        },
        Dto::KvDelete(delete) => PluginStoreRequest::KvDelete {
            scope: store_scope(delete.scope),
            key: delete.key,
        },
        Dto::KvList(list) => PluginStoreRequest::KvList {
            scope: store_scope(list.scope),
            prefix: list.prefix,
        },
        Dto::SettingsGet => PluginStoreRequest::SettingsGet,
    }
}

fn store_scope(scope: KvScope) -> StoreScope {
    match scope {
        KvScope::Global => StoreScope::Global,
        KvScope::User => StoreScope::User,
    }
}

/// A task's plan and report in core terms; invalid paths fail the job as the plugin's error.
pub(super) fn plugin_output_of(
    job: &Job,
    output: dto::PluginTaskOutput,
) -> Result<PluginTaskOutput, DomainError> {
    let plugin_id = job.task.as_ref().map_or("", |task| &task.plugin_id);
    let plan = output.plan.map(|plan| from_runtime_plan(plan, plugin_id));
    let plan = plan.transpose().map_err(|error| {
        let message = format!("The task returned an invalid plan: {}", error.message);
        DomainError::new(DomainErrorCode::PluginError, message)
            .with_details([("pluginId", plugin_id.into())])
    })?;
    let report = output
        .report
        .map(|report| from_runtime_report(report, plugin_id));
    Ok(PluginTaskOutput {
        plan,
        report: report.transpose()?,
    })
}
