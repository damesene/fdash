//! Download jobs, from the claim of the browser to the end of the file.

use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::jobs::DOWNLOAD_CLAIM_MS;
use fdash_application::plugins::{PluginRuntime, PluginTaskOutput, PluginTaskSupport};
use fdash_application::ports::{
    ByteSource, Clock as _, DownloadScheduler, ExitStatus, IncomingStream, JobScheduler,
    PlanPlugin, PlanPluginsLaunch, PluginHostSpec, PluginTaskLaunch, StepOutput, StreamError,
    WorkerEvent, WorkerExitReason,
};
use fdash_application::testing::test_path;
use fdash_domain::{
    DomainError, DomainErrorCode, DownloadRun, EntryName, Job, JobResult, JobStatus, UserId,
    UserIdentity, create_download_job,
};
use futures_util::StreamExt as _;

use super::support::{LIMITS, TestJobs, code, failed, killed, new_job};

fn run() -> DownloadRun {
    DownloadRun {
        plugin_id: "archive-zip".to_owned(),
        operation_id: "pack".to_owned(),
        sources: vec![test_path("/media/photos")],
        file_name: EntryName::parse("photos.zip").unwrap(),
        mime: "application/zip".to_owned(),
    }
}

/// The plugins of every plan job: one with the operations `pack` and `unpack`.
#[derive(Debug)]
struct ZipPlugin;

fn no_task() -> DomainError {
    DomainError::new(DomainErrorCode::Unsupported, "No plugin tasks here")
}

#[async_trait]
impl PluginTaskSupport for ZipPlugin {
    async fn prepare(&self, _: &Job) -> Result<PluginTaskLaunch, DomainError> {
        Err(no_task())
    }

    async fn complete(&self, _: &Job, _: PluginTaskOutput) -> Result<JobResult, DomainError> {
        Err(no_task())
    }

    fn interrupted_reason(&self, _: &Job) -> Option<String> {
        None
    }

    async fn prepare_plan(&self, _: &Job) -> Result<Option<PlanPluginsLaunch>, DomainError> {
        let plugin = PluginHostSpec {
            plugin_id: "archive-zip".to_owned(),
            version: "1.3.0".to_owned(),
            location: "/plugins/archive-zip".to_owned(),
            server_entry: "dist/server.js".to_owned(),
            runtime: PluginRuntime::Js,
        };
        Ok(Some(PlanPluginsLaunch {
            plugins: vec![PlanPlugin {
                plugin,
                providers: Vec::new(),
                operation_outputs: vec![
                    ("pack".to_owned(), StepOutput::File),
                    ("unpack".to_owned(), StepOutput::Directory),
                ],
            }],
            caller: UserIdentity::owner(),
        }))
    }
}

/// A worker's file: its chunks, then its end or an abort.
#[derive(Debug)]
struct Chunks {
    left: VecDeque<&'static str>,
    aborts: bool,
    dropped: Arc<AtomicBool>,
}

#[async_trait]
impl IncomingStream for Chunks {
    fn id(&self) -> u32 {
        1
    }

    async fn next(&mut self) -> Option<Result<Bytes, StreamError>> {
        match self.left.pop_front() {
            Some(chunk) => Some(Ok(Bytes::from_static(chunk.as_bytes()))),
            None if self.aborts => Some(Err(StreamError::Aborted)),
            None => None,
        }
    }

    fn next_blocking(&mut self) -> Option<Result<Bytes, StreamError>> {
        None
    }
}

impl Drop for Chunks {
    fn drop(&mut self) {
        self.dropped.store(true, Ordering::SeqCst);
    }
}

/// The event that a file begins, and whether its stream was given up.
fn file(chunks: &[&'static str], aborts: bool) -> (WorkerEvent, Arc<AtomicBool>) {
    let dropped = Arc::new(AtomicBool::new(false));
    let stream = Chunks {
        left: chunks.iter().copied().collect(),
        aborts,
        dropped: Arc::clone(&dropped),
    };
    (WorkerEvent::Download(Box::new(stream)), dropped)
}

async fn read(mut bytes: ByteSource) -> Result<String, DomainError> {
    let mut text = String::new();
    while let Some(chunk) = bytes.next().await {
        text.push_str(std::str::from_utf8(&chunk?).unwrap());
    }
    Ok(text)
}

fn setup() -> TestJobs {
    TestJobs::with(LIMITS, |deps| deps.plugin_tasks = Some(Arc::new(ZipPlugin)))
}

fn create(test: &TestJobs, id: &str) -> Job {
    let job = create_download_job(new_job(id, test.clock.now()), &run()).unwrap();
    let created = test.coordinator.create_download(job, run());
    test.run(created).unwrap()
}

fn claim(test: &TestJobs, job: &Job) -> ByteSource {
    let owner = UserIdentity::owner().id;
    let claimed = test.coordinator.claim_download(&job.id, &owner);
    test.run(claimed).unwrap().bytes
}

fn claim_error(test: &TestJobs, job: &Job, user: &UserId) -> DomainErrorCode {
    let claimed = test.coordinator.claim_download(&job.id, user);
    code(test.run(claimed))
}

#[test]
fn wait_unclaimed_without_a_worker_then_run_the_operation_and_stream_its_file() {
    let test = setup();
    let owner = UserIdentity::owner().id;
    let job = create(&test, "d1");
    assert_eq!(test.status(&job), JobStatus::Queued);
    assert!(test.pool.workers.is_empty());
    let claimed = test.run(test.coordinator.claim_download(&job.id, &owner));
    let claimed = claimed.unwrap();
    assert_eq!(claimed.file_name, run().file_name);
    assert_eq!(claimed.mime, "application/zip");
    assert_eq!(test.status(&job), JobStatus::Running);
    // The worker runs the operation as the download output kind, with the run's items.
    let download = test.worker(&job).request.download.clone().unwrap();
    assert_eq!(download.run, run());
    let mut outputs = download.plugins.plugins[0].operation_outputs.clone();
    outputs.sort_by(|(one, _), (other, _)| one.cmp(other));
    let expected = [
        ("pack".to_owned(), StepOutput::Download),
        ("unpack".to_owned(), StepOutput::Directory),
    ];
    assert_eq!(outputs, expected);
    test.emit(&job, file(&["PK", "zip"], false).0);
    assert_eq!(test.run(read(claimed.bytes)), Ok("PKzip".to_owned()));
    test.succeed(&job);
    assert_eq!(test.status(&job), JobStatus::Succeeded);
    // A download is fetched once.
    let again = claim_error(&test, &job, &owner);
    assert_eq!(again, DomainErrorCode::InvalidTransition);
}

#[test]
fn are_not_found_for_another_user_and_cancel_before_their_browser_fetched_them() {
    let test = setup();
    let job = create(&test, "d1");
    let someone = UserId::parse("someone").unwrap();
    let other = claim_error(&test, &job, &someone);
    assert_eq!(other, DomainErrorCode::NotFound);
    test.run(test.coordinator.cancel(&job.id)).unwrap();
    assert_eq!(test.status(&job), JobStatus::Cancelled);
    let late = claim_error(&test, &job, &UserIdentity::owner().id);
    assert_eq!(late, DomainErrorCode::InvalidTransition);
}

#[test]
fn fail_the_bytes_with_the_jobs_error_without_a_file_or_when_the_stream_aborts() {
    let test = setup();
    let completed = (WorkerExitReason::Completed, ExitStatus::Code(0));
    let job = create(&test, "d1");
    let bytes = claim(&test, &job);
    test.emit(&job, failed(DomainErrorCode::PluginError, "no"));
    test.exit(&job, completed.0, completed.1.clone());
    assert_eq!(test.status(&job), JobStatus::Failed);
    assert_eq!(code(test.run(read(bytes))), DomainErrorCode::PluginError);

    let second = create(&test, "d2");
    let bytes = claim(&test, &second);
    test.emit(&second, file(&["PK"], true).0);
    test.emit(&second, failed(DomainErrorCode::IoError, "disk"));
    test.exit(&second, completed.0, completed.1);
    assert_eq!(code(test.run(read(bytes))), DomainErrorCode::IoError);
}

#[test]
fn cancel_the_job_when_the_browser_stops_reading_before_the_end() {
    let test = setup();
    let job = create(&test, "d1");
    let mut bytes = claim(&test, &job);
    let (begins, dropped) = file(&["PK", "more", "rest"], false);
    test.emit(&job, begins);
    assert!(test.run(bytes.next()).unwrap().is_ok());
    drop(bytes);
    assert!(dropped.load(Ordering::SeqCst));
    test.tasks.settle();
    assert_eq!(test.status(&job), JobStatus::Cancelling);
    assert_eq!(test.worker(&job).cancel_reasons.len(), 1);
    test.exit(&job, WorkerExitReason::KilledAfterCancel, killed());
    assert_eq!(test.status(&job), JobStatus::Cancelled);
}

/// The browser can go away before the first byte: nothing is read then.
#[test]
fn cancel_the_job_when_the_browser_goes_away_while_it_waits() {
    let test = setup();
    let job = create(&test, "d1");
    drop(claim(&test, &job));
    test.tasks.settle();
    assert_eq!(test.status(&job), JobStatus::Cancelling);
    let (begins, dropped) = file(&["PK"], false);
    test.emit(&job, begins);
    assert!(dropped.load(Ordering::SeqCst));
}

#[test]
fn expire_when_their_browser_never_fetches_them() {
    let test = setup();
    let old = create(&test, "d1");
    test.clock.advance(DOWNLOAD_CLAIM_MS);
    let fresh = create(&test, "d2");
    test.clock.advance(1);
    // Somebody setting the clock changes nothing.
    test.clock.set(i64::MAX / 2);
    let offered_before = test.clock.elapsed() - DOWNLOAD_CLAIM_MS;
    let expired = test.coordinator.expire_unclaimed_downloads(offered_before);
    assert_eq!(test.run(expired), Ok(1));
    assert_eq!(test.status(&old), JobStatus::Failed);
    assert_eq!(test.status(&fresh), JobStatus::Queued);
}

#[test]
fn fail_queued_or_running_when_the_server_restarts() {
    let test = setup();
    let waiting = create(&test, "d1");
    let running = create(&test, "d2");
    let _bytes = claim(&test, &running);
    // Another coordinator on the same store, as after a restart.
    let jobs = test.store.clone();
    let after = TestJobs::with(LIMITS, |deps| deps.jobs = jobs);
    after.run(after.coordinator.start()).unwrap();
    assert!(after.pool.workers.is_empty());
    for job in [&waiting, &running] {
        let stored = test.stored(job);
        assert_eq!(stored.status, JobStatus::Failed);
        let error = stored.error.unwrap();
        assert_eq!(error.code, DomainErrorCode::DownloadInterrupted);
        let reason = error.details.unwrap().get("reason").cloned();
        assert_eq!(reason, Some("serverRestarted".into()));
    }
}
