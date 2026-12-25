//! What a plugin operation may use while it runs: its inputs, its outputs, progress.

use std::sync::{Mutex, PoisonError};

use fdash_adapters::plugins::mapping::{from_runtime_path, to_runtime_error};
use fdash_adapters::plugins::sandbox::SandboxRuntime;
use fdash_adapters::plugins::{HostCall, PluginProcess, StreamReader, runtime_error};
use fdash_application::ports::ByteReader;
use fdash_contracts::plugin_runtime::{self as runtime, ErrorCode, OutputDecision, PluginError};
use fdash_contracts::{Json, Wire as _};
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};

use super::call_router::{CallImports, Reply};
use crate::executor::{InputTotals, OperationIo, OutputSink};
use crate::plugin_task::TaskFiles;

type Sink<'a> = Box<dyn OutputSink + 'a>;

/// The one output of a download job's operation (ADR-0033): the path the plugin was given (root id
/// empty, the file name as its one segment) and where its bytes go.
pub(super) struct DownloadOutput<'a> {
    pub(super) path: runtime::VfsPath,
    pub(super) sink: Sink<'a>,
}

/// The host imports of one running operation: `files` over its inputs, `outputs.mkdir` and
/// `outputs.begin` through the executor (whose sink then consumes the plugin's stream), and
/// `job.progress` for its totals. Other imports answer `unsupported`. With `download`, the operation
/// writes only the download's file, once, and makes no folder.
pub(super) struct OperationImports<'a> {
    files: TaskFiles<'a>,
    io: &'a dyn OperationIo,
    runtime: &'a SandboxRuntime,
    /// The path of the download, and its sink until it is begun.
    download: Option<(runtime::VfsPath, Mutex<Option<Sink<'a>>>)>,
    /// Why the first output that failed did.
    failed: Mutex<Option<DomainError>>,
}

impl<'a> OperationImports<'a> {
    pub(super) fn new(
        files: TaskFiles<'a>,
        io: &'a dyn OperationIo,
        runtime: &'a SandboxRuntime,
        download: Option<DownloadOutput<'a>>,
    ) -> Self {
        Self {
            files,
            io,
            runtime,
            download: download.map(|output| (output.path, Mutex::new(Some(output.sink)))),
            failed: Mutex::default(),
        }
    }

    /// How the outputs ended, once the call is over.
    pub(super) fn written(self) -> Result<(), DomainError> {
        let failed = self.failed.into_inner();
        failed
            .unwrap_or_else(PoisonError::into_inner)
            .map_or(Ok(()), Err)
    }

    fn mkdir(&self, path: runtime::VfsPath) -> Result<Json, PluginError> {
        if self.download.is_some() {
            let message = "A download's operation makes no folder";
            return Err(runtime_error(ErrorCode::Unsupported, message));
        }
        let made = self.io.mkdir(&domain_path(path)?);
        made.map(|()| Json::Null)
            .map_err(|error| to_runtime_error(&error))
    }

    fn begin(
        &self,
        path: runtime::VfsPath,
        mtime_ms: Option<i64>,
    ) -> Result<Option<Sink<'a>>, PluginError> {
        let Some((download_path, sink)) = &self.download else {
            let sink = self.io.begin(&domain_path(path)?, mtime_ms);
            return sink.map_err(|error| to_runtime_error(&error));
        };
        let sink = (path == *download_path)
            .then(|| sink.lock().unwrap_or_else(PoisonError::into_inner).take())
            .flatten();
        let refused = || {
            let message = "A download's operation writes only its one file, once";
            runtime_error(ErrorCode::InvalidInput, message)
        };
        sink.map(Some).ok_or_else(refused)
    }

    /// Feeds the plugin's output stream into the sink; a lost stream fails the file.
    fn write(&self, plugin: &PluginProcess, stream: u64, sink: Sink<'a>, reply: Reply) {
        // Claimed before the plugin may write and end its call.
        let stream = plugin.take_stream(stream);
        reply.send(Ok(OutputDecision::Write.to_json()));
        let mut data: Box<dyn ByteReader> = match self.runtime.block_on(stream) {
            Some(stream) => Box::new(StreamReader::new(stream, plugin.plugin_id())),
            None => Box::new(LostStream(plugin.plugin_id().to_owned())),
        };
        if let Err(error) = sink.write(&mut *data) {
            let mut failed = self.failed.lock().unwrap_or_else(PoisonError::into_inner);
            failed.get_or_insert(error);
        }
    }
}

impl CallImports for OperationImports<'_> {
    fn serve(&self, plugin: &PluginProcess, call: HostCall, reply: Reply) {
        if let Some(served) = self.files.serve(plugin, &call) {
            return reply.send(served);
        }
        match call {
            HostCall::OutputsMkdir(mkdir) => reply.send(self.mkdir(mkdir.path)),
            HostCall::OutputsBegin(begin) => match self.begin(begin.path, begin.mtime_ms) {
                Ok(Some(sink)) => self.write(plugin, begin.stream, sink, reply),
                Ok(None) => reply.send(Ok(OutputDecision::Skip.to_json())),
                Err(error) => reply.send(Err(error)),
            },
            call => {
                let message = format!("'{}' is not available here", call.method());
                reply.send(Err(runtime_error(ErrorCode::Unsupported, message)));
            }
        }
    }

    fn hear(&self, call: HostCall) {
        if let HostCall::JobProgress(progress) = call {
            self.io.progress(InputTotals {
                bytes: progress.update.bytes_total,
                items: progress.update.items_total,
            });
        }
    }

    fn read(&self, bytes: u64) {
        self.io.input_bytes(bytes);
    }
}

fn domain_path(path: runtime::VfsPath) -> Result<VfsPath, PluginError> {
    from_runtime_path(path).map_err(|error| to_runtime_error(&error))
}

/// Stands for a stream that never came, with the id of its plugin.
#[derive(Debug)]
struct LostStream(String);

impl ByteReader for LostStream {
    fn read(&mut self, _: &mut [u8]) -> Result<usize, DomainError> {
        let message = "The plugin's output stream did not arrive";
        let error = DomainError::new(DomainErrorCode::PluginError, message);
        Err(error.with_details([
            ("pluginId", self.0.as_str().into()),
            ("reason", "protocolError".into()),
        ]))
    }
}
