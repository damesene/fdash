//! No counterpart: a job that logs faster than a disk stores, with a real process and a real database. The Node
//! core has no limit for what waits. Which lines are dropped depends on the machine, so other tests look at that
//! (`log_lines.rs` of `fdash-application`).

use std::sync::Arc;
use std::time::Duration;

use fdash_adapters::process::{ProcessWorkerPool, WorkerLimits, WorkerPoolOptions};
use fdash_adapters::server::{MAX_LOG_LINES_PER_JOB, SqliteDatabase, SqliteJobRepository};
use fdash_adapters::system::TokioTaskSpawner;
use fdash_application::jobs::{JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits};
use fdash_application::ports::{JobLogEntry, JobRepository as _, JobScheduler as _, Program};
use fdash_application::testing::{
    FakeClock, InMemoryRootRegistry, RecordingEventPublisher, RecordingLogger,
};
use fdash_contracts::WORKER_PROTOCOL_VERSION;
use fdash_domain::JobStatus;

use super::harness::{copy, media, options, plan_job};
use super::real_processes::{LIMIT, fixture, launcher};

#[tokio::test]
async fn a_job_that_logs_without_a_pause_ends_with_its_result() {
    let logger = Arc::new(RecordingLogger::default());
    let pool = ProcessWorkerPool::new(WorkerPoolOptions {
        worker: Program::Node {
            entry: fixture("chatty-worker.mjs"),
            runtime_args: vec!["--conditions=@fdash-app/source".to_owned()],
            permissions: None,
        },
        env: vec![(
            "FDASH_PROTOCOL_VERSION".to_owned(),
            WORKER_PROTOCOL_VERSION.to_string(),
        )],
        orphans: None,
        limits: WorkerLimits {
            heartbeat_timeout: LIMIT,
            ..WorkerLimits::default()
        },
        ..options(
            Arc::new(launcher()),
            InMemoryRootRegistry::new([media()]),
            logger.clone(),
        )
    });
    let folder = tempfile::tempdir().expect("a folder");
    let database = SqliteDatabase::open(&folder.path().join("jobs.sqlite")).expect("a database");
    let database = Arc::new(database);
    let jobs = Arc::new(SqliteJobRepository::new(database, logger.clone()));
    let runtime = tokio::runtime::Handle::current();
    let coordinator = JobCoordinator::new(JobCoordinatorDeps {
        jobs: jobs.clone(),
        pool: Arc::new(pool),
        roots: Arc::new(InMemoryRootRegistry::default()),
        events: Arc::new(RecordingEventPublisher::default()),
        clock: Arc::new(FakeClock::new(1)),
        logger: logger.clone(),
        tasks: Arc::new(TokioTaskSpawner::new(runtime, logger.clone())),
        limits: JobCoordinatorLimits {
            max_concurrent: 1,
            max_concurrent_per_root: 1,
            fast_lane_slots: 1,
        },
        plugin_tasks: None,
    });
    let job = coordinator.submit(plan_job("job-1", vec![copy()])).await;
    let job = job.expect("it is queued");
    let ended = tokio::time::timeout(LIMIT, async {
        loop {
            let job = jobs.get(&job.id).await.expect("the job");
            if job.status.is_terminal() {
                return job;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    });
    let ended = ended.await.expect("the job ends");
    assert_eq!(
        ended.status,
        JobStatus::Succeeded,
        "{:?}",
        logger.records.all().last()
    );
    let stored = jobs.logs(&job.id).await.expect("the lines");
    let said = |line: &JobLogEntry| line.message.to_string_lossy().into_owned();
    let stored: Vec<String> = stored.iter().map(said).collect();
    assert!(stored.len() <= MAX_LOG_LINES_PER_JOB);
    assert_eq!(stored.last().expect("a line"), "line 400000");
}
