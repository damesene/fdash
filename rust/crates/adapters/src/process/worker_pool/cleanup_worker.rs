//! Counterpart of `packages/adapters-node/src/process/cleanup-worker.ts`.

use fdash_application::ports::{KillSignal, LinkEvent, StartedProcess};
use fdash_contracts::{
    Contract as _, Wire as _, WorkerJob, WorkerJobCleanup, WorkerJobCleanupJobsItem,
    WorkerJobCleanupJobsItemPlacesItem, WorkerRoot, WorkerToSupervisor, WorkerToSupervisorResult,
    WorkerToSupervisorResultStatus,
};
use fdash_core_api::wire::to_path_dto;
use fdash_json::Json;
use tokio::time::{Instant, sleep_until};

use super::cleanups::CleanupWork;
use super::messages::log_level;
use super::options::WorkerPoolOptions;
use super::spawn_worker;
use super::start_job::start_message;

pub(super) fn cleanup_job(
    id: String,
    roots: Vec<WorkerRoot>,
    work: &[CleanupWork],
) -> WorkerJobCleanup {
    let jobs = work.iter().map(|work| {
        let places = work.places.iter();
        WorkerJobCleanupJobsItem {
            job_id: work.job_id.to_string(),
            places: places
                .map(|place| WorkerJobCleanupJobsItemPlacesItem {
                    dir: to_path_dto(&place.dir),
                    deep: place.deep,
                })
                .collect(),
            files: work.files.iter().map(to_path_dto).collect(),
            unbounded: work.unbounded,
        }
    });
    WorkerJobCleanup {
        id,
        attempt: 1,
        roots,
        jobs: jobs.collect(),
    }
}

/// Runs one `cleanup` job in a worker process (P-8): the partial files of jobs interrupted by a server
/// restart are searched and removed there, not in the server (principle 3), and the server listens
/// meanwhile (brief 14 item 9). Supervised like a job worker: every message checked, the heartbeat
/// timeout enforced, killed on a protocol error. Returns when the process has ended, with whether it
/// removed everything it was asked to, or when the time limit has passed: a walk stuck in a blocked
/// file system call keeps sending heartbeats. The worker is then killed without waiting for its exit,
/// because a process stuck in the kernel may take long to go. Failures are logged.
pub(super) async fn run_cleanup_worker(options: &WorkerPoolOptions, job: WorkerJobCleanup) -> bool {
    let id = job.id.clone();
    let warn = |message: &str, more: Option<(&str, Json)>| {
        let own = ("cleanupJobId", id.as_str().into());
        options.logger.warn(message, more.into_iter().chain([own]));
    };
    let StartedProcess {
        process,
        mut events,
    } = match spawn_worker(options, &id) {
        Ok(started) => started,
        Err(error) => {
            let reason = Some(("reason", error.message.into()));
            warn("The cleanup worker could not be started", reason);
            return false;
        }
    };
    let kill = |message: &str| {
        warn(message, None);
        process.kill(KillSignal::Kill);
    };
    let mut job = Some(job);
    let mut succeeded = false;
    let limit = Instant::now() + options.limits.cleanup;
    let mut silent = Some(Instant::now() + options.limits.heartbeat_timeout);
    loop {
        tokio::select! {
            biased;
            () = sleep_until(limit) => {
                let limit = u32::try_from(options.limits.cleanup.as_millis()).unwrap_or(u32::MAX);
                let message = "The cleanup of interrupted jobs took too long; killing it and starting the waiting jobs";
                warn(message, Some(("timeLimitMs", limit.into())));
                process.kill(KillSignal::Kill);
                return succeeded;
            }
            event = events.recv() => {
                let message = match event {
                    Some(LinkEvent::Message(message, _)) => message,
                    Some(LinkEvent::Exited(_)) | None => return succeeded,
                    Some(LinkEvent::Invalid(problem)) => {
                        kill(&format!("The cleanup worker broke its link: {problem}"));
                        continue;
                    }
                    // A cleanup sends no streams.
                    Some(LinkEvent::Stream(_) | LinkEvent::Disconnected) => continue,
                };
                let Ok(message) = WorkerToSupervisor::parse(message) else {
                    kill("The cleanup worker sent an invalid message");
                    continue;
                };
                silent = Some(Instant::now() + options.limits.heartbeat_timeout);
                match message {
                    WorkerToSupervisor::Ready if job.is_some() => {
                        if let Some(job) = job.take() {
                            let start = start_message(WorkerJob::Cleanup(job), options);
                            process.send(start.to_json_text());
                        }
                    }
                    WorkerToSupervisor::Heartbeat(_) => {}
                    WorkerToSupervisor::Log(log) => {
                        let fields = log.fields.unwrap_or_default().into_iter();
                        let own = ("cleanupJobId".into(), id.as_str().into());
                        let text = log.message.to_string_lossy();
                        let fields = fields.chain([own]).collect();
                        options.logger.log(log_level(log.level), &text, fields);
                    }
                    WorkerToSupervisor::Result(result) => {
                        succeeded = result.status == WorkerToSupervisorResultStatus::Succeeded;
                        if !succeeded {
                            warn("The cleanup of interrupted jobs did not finish", Some(outcome(&result)));
                        }
                    }
                    _ => kill("The cleanup worker sent a message a cleanup does not use"),
                }
            }
            () = async {
                match silent {
                    Some(at) => sleep_until(at).await,
                    None => std::future::pending().await,
                }
            } => {
                silent = None;
                kill("The cleanup worker stopped responding; killing it");
            }
        }
    }
}

/// How it ended: the code of its error when it gave one, its status otherwise.
fn outcome(result: &WorkerToSupervisorResult) -> (&'static str, Json) {
    match &result.error {
        Some(error) => ("code", error.code.as_str().into()),
        None => ("status", result.status.as_str().into()),
    }
}
