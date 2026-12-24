//! Counterpart of `run` in `packages/job-runtime/src/plugin-sandbox/plan-sandboxes.ts`.

use std::collections::HashMap;
use std::sync::{Arc, mpsc};

use fdash_adapters::plugins::mapping::to_runtime_path;
use fdash_adapters::plugins::sandbox::{PlanSandboxes, SandboxRuntime};
use fdash_application::ports::CancelSignal;
use fdash_contracts::WireText;
use fdash_contracts::WorkerPluginCodeOperationOutputsValue as DeclaredOutput;
use fdash_contracts::plugin_runtime::{self as runtime, OperationRequest, OperationsRunParams};
use fdash_domain::{DomainError, DomainErrorCode, OutputKind, PluginOperation, UserIdentity};

use super::call_router::{CallRouter, Event};
use super::operation_imports::{DownloadOutput, OperationImports};
use crate::executor::{OperationIo, PluginOperationRunner};
use crate::plugin_task::TaskFiles;

/// Runs the plugin operations of a job in its sandboxes.
#[derive(Debug)]
pub(super) struct OperationRunner<'a> {
    pub(super) runtime: &'a SandboxRuntime,
    pub(super) sandboxes: &'a PlanSandboxes,
    /// By plugin id: each serves the imports of one sandbox.
    pub(super) routers: HashMap<WireText, Arc<CallRouter>>,
    pub(super) caller: UserIdentity,
    pub(super) signal: CancelSignal,
}

impl OperationRunner<'_> {
    fn declared_output(&self, plugin_id: &str, operation_id: &str) -> Option<DeclaredOutput> {
        let plugin = self.sandboxes.plugin(plugin_id)?;
        let outputs = plugin.code.operation_outputs.as_ref()?;
        outputs.get(operation_id).copied()
    }

    /// Runs a plan's operation, or with `download` a download job's (ADR-0033): its one output is the
    /// download's file. Returns after every output it began was written or failed.
    pub(super) fn run_operation(
        &self,
        operation: &PluginOperation,
        io: &dyn OperationIo,
        download: Option<DownloadOutput<'_>>,
    ) -> Result<(), DomainError> {
        let router = self.routers.get(&operation.plugin_id.as_str().into());
        let kind = self.declared_output(&operation.plugin_id, &operation.operation_id);
        let process = self.sandboxes.process(&operation.plugin_id);
        let process = self.runtime.block_on(process)?;
        let is_download = kind == Some(DeclaredOutput::Download);
        let kind = kind.filter(|_| is_download == download.is_some());
        let (Some(kind), Some(router)) = (kind, router) else {
            let message = "Unknown operation";
            return Err(DomainError::new(DomainErrorCode::PluginError, message));
        };
        let outputs = match &download {
            Some(download) => vec![download.path.clone()],
            None => operation
                .declared_outputs
                .iter()
                .map(to_runtime_path)
                .collect(),
        };
        let request = OperationRequest {
            operation_id: operation.operation_id.as_str().into(),
            input: operation.input.clone(),
            inputs: operation.inputs.iter().map(to_runtime_path).collect(),
            outputs,
            output_kind: match kind {
                DeclaredOutput::File => runtime::OutputKind::File,
                DeclaredOutput::Directory => runtime::OutputKind::Directory,
                DeclaredOutput::Download => runtime::OutputKind::Download,
            },
        };
        let (sender, events) = mpsc::channel();
        let reads = sender.clone();
        let files = TaskFiles::new(
            Box::new(|path| io.input(path)),
            self.signal.clone(),
            Arc::new(move |bytes| {
                // A file may be read on after its operation has ended.
                let _heard = reads.send(Event::Read(bytes));
            }),
        );
        let imports = OperationImports::new(files, io, self.runtime, download);
        let done = router.run(&imports, (sender, &events), |route| {
            let call = process.call(&self.caller, None, |call| {
                route.is_for(call.id);
                OperationsRunParams { call, request }
            });
            self.runtime.block_on(call)
        });
        if self.signal.is_cancelled() {
            let message = "The job was cancelled";
            return Err(DomainError::new(DomainErrorCode::Cancelled, message));
        }
        done.and_then(|()| imports.written())
    }
}

impl PluginOperationRunner for OperationRunner<'_> {
    /// An operation a plan runs; one run as a download job's (ADR-0033) is none.
    fn output_kind(&self, plugin_id: &str, operation_id: &str) -> Option<OutputKind> {
        match self.declared_output(plugin_id, operation_id)? {
            DeclaredOutput::File => Some(OutputKind::File),
            DeclaredOutput::Directory => Some(OutputKind::Directory),
            DeclaredOutput::Download => None,
        }
    }

    fn run(&self, operation: &PluginOperation, io: &dyn OperationIo) -> Result<(), DomainError> {
        self.run_operation(operation, io, None)
    }
}
