//! The worker processes that scan text files (ADR-0051).

use std::sync::Arc;

use fdash_application::ports::{
    CountedSteps, IdGenerator as _, KillSignal, LinkEvent, LinkEvents, ManagedProcess, ScannedFile,
    StartedProcess, TextMatch, TextPart, TextScanEvent, TextScanEvents, TextScanRequest,
    TextScanTask, TextScanner, TextTail, WantedMatches,
};
use fdash_contracts::{
    self as dto, Contract as _, TextByteRange, TextScan, TextScanBreak, TextScanCount,
    TextScanLineStart, TextScanMatches, TextStepRange, TextSteps, TextWanted, TextWantedFirst,
    TextWantedLast, TextWantedParts, Wire as _, WorkerJob, WorkerJobTextScan,
    WorkerJobTextScanTail, WorkerToSupervisor, WorkerToSupervisorResult,
    WorkerToSupervisorResultStatus,
};
use fdash_core_api::wire::{error_from_dto, text_encoding_to_dto, to_path_dto};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{Json, from_integer};
use futures_util::{StreamExt as _, stream};
use tokio::time::timeout;

use super::compiled_forms::{CompiledForms, Uncompiled};
use super::messages::log_level;
use super::options::WorkerPoolOptions;
use super::plugin_jobs::{hello, plugin_code, sandbox, texts};
use super::spawn_worker;
use super::start_job::{read_only, start_message};
use crate::plugins::mapping::to_runtime_caller;
use crate::system::UuidV7IdGenerator;

/// What the ids of scans begin with, which stand in the command lines of their workers like those of jobs.
const SCAN_ID: &str = "scan";

/// Starts one worker process for each scan, supervised like a job worker: every message is checked, one that is silent for
/// too long is killed. It is killed as well when nobody listens any more; it has nothing to finish.
#[derive(Debug)]
pub struct ProcessTextScanner {
    options: Arc<WorkerPoolOptions>,
}

impl ProcessTextScanner {
    pub(super) const fn new(options: Arc<WorkerPoolOptions>) -> Self {
        Self { options }
    }
}

impl TextScanner for ProcessTextScanner {
    fn scan(&self, request: TextScanRequest) -> TextScanEvents {
        let options = Arc::clone(&self.options);
        let started = stream::once(async move { Scanning::start(options, request).await });
        started
            .flat_map(|scanning| match scanning {
                Ok(scanning) => events_of(scanning),
                Err(error) => stream::iter([Err(error)]).boxed(),
            })
            .boxed()
    }
}

fn events_of(scanning: Scanning) -> TextScanEvents {
    let next = async |mut scanning: Scanning| match scanning.next().await {
        Ok(Some(event)) => Some((Ok(event), Some(scanning))),
        Ok(None) => None,
        Err(error) => Some((Err(error), None)),
    };
    let events = stream::unfold(
        Some(scanning),
        move |state| async move { next(state?).await },
    );
    events.boxed()
}

/// A process at work. Dropping it kills the process.
struct Scanning {
    options: Arc<WorkerPoolOptions>,
    id: String,
    process: Arc<dyn ManagedProcess>,
    events: LinkEvents,
    /// Until the worker is ready for it.
    job: Option<WorkerJobTextScan>,
}

impl Drop for Scanning {
    fn drop(&mut self) {
        self.process.kill(KillSignal::Kill);
    }
}

impl Scanning {
    async fn start(
        options: Arc<WorkerPoolOptions>,
        request: TextScanRequest,
    ) -> Result<Self, DomainError> {
        let id = format!("{SCAN_ID}-{}", UuidV7IdGenerator.next());
        let wasm = options.plugins.as_ref();
        let wasm = wasm.and_then(|plugins| plugins.wasm.as_ref());
        let compiled = match Uncompiled::of_mounts(request.plugins.as_ref(), wasm) {
            Some(uncompiled) => uncompiled.compiled().await?,
            None => CompiledForms::new(),
        };
        let job = scan_job(id.clone(), &request, &options, &compiled)?;
        let StartedProcess { process, events } = spawn_worker(&options, &id)?;
        Ok(Self {
            options,
            id,
            process,
            events,
            job: Some(job),
        })
    }

    /// The next thing the worker reports; `None` when it has done what it was asked to.
    async fn next(&mut self) -> Result<Option<TextScanEvent>, DomainError> {
        loop {
            let limit = self.options.limits.heartbeat_timeout;
            let Ok(event) = timeout(limit, self.events.recv()).await else {
                return Err(self.ended("unresponsive", "The scan stopped responding"));
            };
            let message = match event {
                Some(LinkEvent::Message(message, _)) => message,
                Some(LinkEvent::Exited(_)) | None => {
                    return Err(self.ended("crashed", "The scan ended unexpectedly"));
                }
                Some(LinkEvent::Invalid(problem)) => return Err(self.broken(&problem)),
                // A scan sends no streams. How it ended follows a lost link.
                Some(LinkEvent::Stream(_) | LinkEvent::Disconnected) => continue,
            };
            let Ok(message) = WorkerToSupervisor::parse(message) else {
                return Err(self.broken("It sent an invalid message"));
            };
            match message {
                WorkerToSupervisor::Ready if self.job.is_some() => {
                    if let Some(job) = self.job.take() {
                        let start = start_message(WorkerJob::TextScan(job), &self.options);
                        self.process.send(start.to_json_text());
                    }
                }
                WorkerToSupervisor::Heartbeat(_) => {}
                WorkerToSupervisor::TextProgress(progress) => {
                    return Ok(Some(TextScanEvent::Progress(progress.read)));
                }
                WorkerToSupervisor::TextSteps(steps) => {
                    return Ok(Some(TextScanEvent::Steps(counted_steps(steps))));
                }
                WorkerToSupervisor::TextPlace(place) => {
                    let (breaks, byte) = (place.breaks, place.byte);
                    return Ok(Some(TextScanEvent::Place { breaks, byte }));
                }
                WorkerToSupervisor::TextMatches(found) => {
                    let matches = found.matches.into_iter();
                    let matches =
                        matches.map(|dto::TextMatch { byte, bytes }| TextMatch { byte, bytes });
                    return Ok(Some(TextScanEvent::Matches(matches.collect())));
                }
                WorkerToSupervisor::TextParts(found) => {
                    let parts = found.parts.into_iter();
                    let parts =
                        parts.map(|dto::TextPart { byte, matches }| TextPart { byte, matches });
                    return Ok(Some(TextScanEvent::Parts(parts.collect())));
                }
                WorkerToSupervisor::Log(log) => {
                    let fields = log.fields.unwrap_or_default().into_iter();
                    let own = ("scanId".into(), self.id.as_str().into());
                    let text = log.message.to_string_lossy();
                    let fields = fields.chain([own]).collect();
                    self.options.logger.log(log_level(log.level), &text, fields);
                }
                WorkerToSupervisor::Result(result) => return result_of(&result).map(|()| None),
                _ => return Err(self.broken("It sent a message a scan does not use")),
            }
        }
    }

    fn ended(&self, reason: &str, message: &str) -> DomainError {
        self.warn(message);
        DomainError::new(DomainErrorCode::IoError, message)
            .with_details([("reason", reason.into())])
    }

    fn broken(&self, how: &str) -> DomainError {
        self.warn(how);
        let message = "The scan ended with an invalid message";
        DomainError::new(DomainErrorCode::ProtocolError, message)
    }

    fn warn(&self, how: &str) {
        let fields: [(&str, Json); 2] = [("scanId", self.id.as_str().into()), ("how", how.into())];
        let message = "A scan of a text file did not end well";
        self.options.logger.warn(message, fields);
    }
}

fn result_of(result: &WorkerToSupervisorResult) -> Result<(), DomainError> {
    if result.status == WorkerToSupervisorResultStatus::Succeeded {
        return Ok(());
    }
    let stopped = || DomainError::new(DomainErrorCode::Cancelled, "The scan was stopped");
    Err(result.error.as_ref().map_or_else(stopped, error_from_dto))
}

fn counted_steps(steps: TextSteps) -> CountedSteps {
    let breaks = steps.breaks.into_iter();
    CountedSteps {
        first: steps.first,
        breaks: breaks
            .map(|breaks| u32::try_from(breaks).unwrap_or(u32::MAX))
            .collect(),
        tail: TextTail {
            end: steps.end,
            digest: steps.digest.to_string_lossy().into_owned(),
        },
        open: steps.open,
    }
}

fn scan_job(
    id: String,
    request: &TextScanRequest,
    options: &WorkerPoolOptions,
    compiled: &CompiledForms,
) -> Result<WorkerJobTextScan, DomainError> {
    let root_id = request.file.path.root_id();
    let root = options.worker_roots.describe(root_id).ok_or_else(|| {
        DomainError::new(DomainErrorCode::NotFound, "Unknown root")
            .with_details([("rootId", root_id.as_str().into())])
    })?;
    let launch = request.plugins.as_ref();
    let with_plugins = launch.and(options.plugins.as_ref());
    if launch.is_some() && with_plugins.is_none() {
        let message = "This fdash does not run plugins in jobs";
        return Err(DomainError::new(DomainErrorCode::Unsupported, message));
    }
    let tail = request.tail.as_ref();
    Ok(WorkerJobTextScan {
        id,
        attempt: 1,
        file: file_dto(&request.file),
        archive: request.archive.as_ref().map(file_dto),
        encoding: text_encoding_to_dto(request.encoding),
        step_bytes: request.step_bytes,
        tail: tail.map(|tail| WorkerJobTextScanTail {
            end: tail.end,
            digest: tail.digest.as_str().into(),
        }),
        scan: task_dto(&request.task),
        roots: vec![read_only(root)],
        plugins: launch.map_or_else(Vec::new, |launch| plugin_code(launch, compiled)),
        sandbox: with_plugins.map(sandbox),
        hello: with_plugins.map(|options| hello!(WorkerJobTextScanHello, options)),
        caller: launch.map(|launch| to_runtime_caller(&launch.caller)),
    })
}

fn file_dto(file: &ScannedFile) -> dto::ScannedFile {
    dto::ScannedFile {
        path: to_path_dto(&file.path),
        size: file.size,
        mtime_ms: from_integer(file.mtime_ms),
        identity: file.identity.as_deref().map(Into::into),
    }
}

fn task_dto(task: &TextScanTask) -> TextScan {
    let bytes = |range: &std::ops::Range<u64>| TextByteRange {
        from: range.start,
        to: range.end,
    };
    match task {
        TextScanTask::Count(steps) => TextScan::Count(TextScanCount {
            steps: steps
                .iter()
                .map(|steps| TextStepRange {
                    from: steps.start,
                    to: steps.end,
                })
                .collect(),
        }),
        TextScanTask::Break { within, nth } => TextScan::Break(TextScanBreak {
            within: bytes(within),
            nth: *nth,
        }),
        TextScanTask::Matches(search) => TextScan::Matches(TextScanMatches {
            query: search.query.as_str().into(),
            match_case: search.match_case,
            within: bytes(&search.within),
            wanted: match search.wanted {
                WantedMatches::First(limit) => TextWanted::First(TextWantedFirst { limit }),
                WantedMatches::Last(limit) => TextWanted::Last(TextWantedLast { limit }),
                WantedMatches::Parts { part_bytes } => {
                    TextWanted::Parts(TextWantedParts { part_bytes })
                }
            },
        }),
        TextScanTask::LineStart { within, before } => TextScan::LineStart(TextScanLineStart {
            within: bytes(within),
            before: before.as_ref().map(bytes),
        }),
    }
}
