//! Counterpart of `packages/adapters-node/src/process/gated-worker.ts`.

use fdash_application::ports::{ExitStatus, WorkerEvent, WorkerExitReason, WorkerResult};
use fdash_domain::{DomainError, JobProgress};
use tokio::sync::watch;

use super::compiled_forms::CompiledForms;
use super::handle::{Command, WorkerLink};
use super::supervised_worker::SupervisedWorker;

/// Opens when a cleanup worker has ended.
#[derive(Debug, Clone)]
pub(super) struct Gate(watch::Receiver<()>);

impl Gate {
    /// Opens when the sender of `running` is dropped.
    pub(super) fn new(running: watch::Receiver<()>) -> Self {
        Self(running)
    }

    pub(super) fn is_open(&self) -> bool {
        self.0.has_changed().is_err()
    }

    pub(super) async fn all_opened(gates: Vec<Self>) {
        for mut gate in gates {
            while gate.0.changed().await.is_ok() {}
        }
    }
}

/// Starts a job's worker only when `opened` returns (P-8): a job resumed while a cleanup worker still
/// removes its old partial files must not write partial files of the same names meanwhile, and none
/// starts beside its worker from a previous run ([`super::LeftoverWorkers`]). A job with WebAssembly plugins
/// also waits until they are compiled, which `opened` answers. Until then
/// a cancel or a kill ends the job at once without a process, with the events a worker would send
/// (a cancelled result and `Exited`, or `Exited` alone). An error of `opened` fails the job in the same way. Meanwhile the job reports progress that is
/// `waiting`, so a client shows that it waits instead of a stalled scan (R-B1).
pub(super) async fn start_when_open(
    opened: impl Future<Output = Result<CompiledForms, DomainError>>,
    mut worker: SupervisedWorker,
) {
    tokio::pin!(opened);
    let link = worker.link();
    let mut told = false;
    let compiled = loop {
        tokio::select! {
            biased;
            command = WorkerLink::command(&mut link.commands) => match command {
                Command::Cancel { .. } => return end(link, Some(cancelled()), WorkerExitReason::Completed),
                // Nothing runs, so ending at once loses nothing.
                Command::Stop | Command::Kill => return end(link, None, WorkerExitReason::Crashed),
                Command::Answer(_) | Command::IntentsRecorded { .. } => {}
            },
            compiled = &mut opened => break compiled,
            () = std::future::ready(()), if !told => {
                told = true;
                link.emit(WorkerEvent::Progress(JobProgress {
                    waiting: true,
                    ..JobProgress::INITIAL
                }));
            }
        }
    };
    let started = compiled.and_then(|compiled| {
        worker.use_compiled(compiled);
        worker.spawn()
    });
    match started {
        Ok(process) => worker.supervise(process).await,
        Err(error) => end(
            worker.link(),
            Some(failed(error)),
            WorkerExitReason::Crashed,
        ),
    }
}

fn end(link: &WorkerLink, result: Option<WorkerResult>, reason: WorkerExitReason) {
    if let Some(result) = result {
        link.emit(WorkerEvent::Result(result));
    }
    link.emit(WorkerEvent::Exited {
        reason,
        status: ExitStatus::Unknown,
        left_files: Vec::new(),
    });
}

fn cancelled() -> WorkerResult {
    WorkerResult::Cancelled { result: None }
}

fn failed(error: DomainError) -> WorkerResult {
    WorkerResult::Failed {
        result: None,
        error: Some(error),
    }
}
