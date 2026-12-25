//! Runs a download job: a plugin operation whose one output goes to the browser (ADR-0033).

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_adapters::plugins::mapping::to_runtime_segment;
use fdash_adapters::plugins::sandbox::sandbox_hello;
use fdash_adapters::plugins::send_bytes;
use fdash_application::ports::{BlockingRoots, BlockingVfs, ByteReader, CancelSignal};
use fdash_contracts::plugin_runtime;
use fdash_contracts::{Json, WorkerJobDownload};
use fdash_core_api::wire::{from_path_dto, from_segment_dto};
use fdash_domain::{DomainError, DomainErrorCode, EntryName, PluginOperation, VfsPath};

use super::operation_imports::DownloadOutput;
use super::plan_plugins::{SandboxJob, with_plugins};
use super::{PluginTools, caller_of};
use crate::executor::{
    ExecutionOutcome, ExecutionStatus, InputTotals, Mounts, OperationIo, OutputSink,
    ProgressTracker,
};
use crate::worker_runtime::JobContext;

/// A download job (ADR-0033): the plugin operation runs in a sandbox of this worker with the job's items
/// as its only readable inputs (mounted ones opened first, like a plan's), and the one file it writes
/// goes on a binary stream to the supervisor, which hands it to the browser. Nothing is written to disk.
/// Progress counts the bytes the plugin read against the totals it reported.
pub(super) fn run_download_job(
    job: &WorkerJobDownload,
    roots: &Arc<dyn BlockingRoots>,
    context: &Arc<JobContext>,
    tools: &PluginTools,
) -> ExecutionOutcome {
    match run(job, roots, context, tools) {
        Ok(()) => ExecutionOutcome::new(ExecutionStatus::Succeeded),
        Err(error)
            if error.code == DomainErrorCode::Cancelled || context.signal().is_cancelled() =>
        {
            ExecutionOutcome::new(ExecutionStatus::Cancelled)
        }
        Err(error) => ExecutionOutcome::failed(error),
    }
}

fn run(
    job: &WorkerJobDownload,
    roots: &Arc<dyn BlockingRoots>,
    context: &Arc<JobContext>,
    tools: &PluginTools,
) -> Result<(), DomainError> {
    let (operation, file_name) = parse(job)?;
    let hello = &job.hello;
    let hello = sandbox_hello(
        &hello.host_version,
        &hello.sdk_versions,
        &hello.capabilities,
    );
    let sandbox_job = SandboxJob {
        plugins: &job.plugins,
        launch: Some((job.sandbox.clone(), hello)),
        caller: caller_of(&job.caller)?,
    };
    let inputs = &operation.inputs;
    with_plugins(
        sandbox_job,
        inputs,
        roots,
        context,
        tools,
        |mounts, plugins| {
            let io = DownloadIo {
                inputs,
                mounts,
                roots: &**roots,
                context,
                progress: Mutex::new(Progress {
                    tracker: ProgressTracker::new(context.clock(), &**context),
                    has_totals: false,
                }),
            };
            let download = DownloadOutput {
                path: plugin_runtime::VfsPath {
                    root_id: "".into(),
                    mounts: Vec::new(),
                    segments: vec![to_runtime_segment(&file_name)],
                },
                sink: Box::new(DownloadSink(context)),
            };
            let ran = plugins.run_operation(&operation, &io, Some(download));
            io.progress().tracker.flush();
            ran
        },
    )?
}

fn parse(job: &WorkerJobDownload) -> Result<(PluginOperation, EntryName), DomainError> {
    let inputs = job.operation.inputs.iter().map(from_path_dto);
    let operation = PluginOperation {
        plugin_id: job.operation.plugin_id.to_string_lossy().into_owned(),
        operation_id: job.operation.operation_id.to_string_lossy().into_owned(),
        input: Json::Null,
        inputs: inputs.collect::<Result<_, _>>()?,
        declared_outputs: Vec::new(),
    };
    Ok((operation, from_segment_dto(&job.file_name)?))
}

/// What the operation may do: read its inputs and say how much there is to do.
#[derive(Debug)]
struct DownloadIo<'a> {
    inputs: &'a [VfsPath],
    mounts: &'a Mounts,
    roots: &'a dyn BlockingRoots,
    context: &'a JobContext,
    progress: Mutex<Progress<'a>>,
}

#[derive(Debug)]
struct Progress<'a> {
    tracker: ProgressTracker<'a>,
    has_totals: bool,
}

impl<'a> DownloadIo<'a> {
    fn progress(&self) -> MutexGuard<'_, Progress<'a>> {
        self.progress.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl OperationIo for DownloadIo<'_> {
    fn signal(&self) -> &CancelSignal {
        self.context.signal()
    }

    /// The provider of an input or a path below one; the plugin may read nothing else.
    fn input(&self, path: &VfsPath) -> Result<Arc<dyn BlockingVfs>, DomainError> {
        if !self.inputs.iter().any(|input| input.contains(path)) {
            let message = "The operation may read only its inputs";
            let error = DomainError::new(DomainErrorCode::PermissionDenied, message);
            return Err(error.with_details([("path", path.to_string().into())]));
        }
        if path.mount().is_none() {
            return self.roots.provider(path.root_id());
        }
        let mounted = self.mounts.get(path.root_key()).cloned();
        mounted.ok_or_else(|| {
            let message = "This job cannot open the archive this path is in";
            DomainError::new(DomainErrorCode::Unsupported, message)
        })
    }

    fn mkdir(&self, _: &VfsPath) -> Result<(), DomainError> {
        let message = "A download makes no folder";
        Err(DomainError::new(DomainErrorCode::Unsupported, message))
    }

    fn begin(
        &self,
        _: &VfsPath,
        _: Option<i64>,
    ) -> Result<Option<Box<dyn OutputSink + '_>>, DomainError> {
        let message = "A download writes only its file";
        Err(DomainError::new(DomainErrorCode::Unsupported, message))
    }

    /// The first totals count.
    fn progress(&self, totals: InputTotals) {
        let mut progress = self.progress();
        if progress.has_totals || totals == InputTotals::default() {
            return;
        }
        progress.has_totals = true;
        let (items, bytes) = (totals.items.unwrap_or(0), totals.bytes.unwrap_or(0));
        progress.tracker.start_working(items, bytes);
    }

    fn input_bytes(&self, bytes: u64) {
        self.progress().tracker.add_bytes(bytes);
    }
}

/// The file's bytes to the supervisor, as fast as it takes them: the stream ends when the plugin's
/// output ends and aborts when that fails or the job is cancelled.
#[derive(Debug)]
struct DownloadSink<'a>(&'a JobContext);

impl OutputSink for DownloadSink<'_> {
    fn write(self: Box<Self>, data: &mut dyn ByteReader) -> Result<(), DomainError> {
        let stream = self.0.open_download();
        send_bytes(data, stream, self.0.signal(), |_| {})
    }
}
