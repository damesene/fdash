//! The pool and the search for orphans with processes in Node, as the TypeScript tests use them.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use fdash_adapters::process::{
    ChildProcessLauncher, OrphanWorkers as _, ProcessWorkerPool, RunningOrphans, WorkerLimits,
    WorkerPoolOptions,
};
use fdash_application::ports::{
    ExitStatus, LinkEvent, ProcessLauncher as _, ProcessSpec, Program, WorkerEvent,
    WorkerExitReason, WorkerPool as _,
};
use fdash_application::testing::{InMemoryRootRegistry, RecordingLogger};
use fdash_contracts::WORKER_PROTOCOL_VERSION;
use fdash_domain::JobId;
use fdash_os::process::resident_bytes;

use super::harness::{copy, media, options, plan_job, request};
use crate::fake_process::{assert_event, run_alone};

/// Longer than any case takes, also on a busy machine.
pub(super) const LIMIT: Duration = Duration::from_secs(60);

pub(super) fn fixture(name: &str) -> String {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let file = std::path::absolute(root.join(name)).expect("a path");
    let file: PathBuf = file.components().collect();
    let file = std::fs::canonicalize(file).expect("the fixture exists");
    let text = file.to_str().expect("a readable path");
    text.strip_prefix(r"\\?\").unwrap_or(text).to_owned()
}

pub(super) fn launcher() -> ChildProcessLauncher {
    ChildProcessLauncher::new("node".into(), std::env::vars_os().collect())
}

#[tokio::test]
#[ignore = "what the next test runs to have its memory for itself, not a test"]
async fn a_worker_runs_out_of_memory() {
    let logger = Arc::new(RecordingLogger::default());
    let roots = InMemoryRootRegistry::new([media()]);
    let pool = ProcessWorkerPool::new(WorkerPoolOptions {
        worker: Program::Node {
            entry: fixture("oom-worker.mjs"),
            runtime_args: vec![
                "--conditions=@fdash-app/source".to_owned(),
                // A small heap: the blow-up ends in V8's out-of-memory abort within a second.
                "--max-old-space-size=48".to_owned(),
            ],
            permissions: None,
        },
        env: vec![(
            "FDASH_PROTOCOL_VERSION".to_owned(),
            WORKER_PROTOCOL_VERSION.to_string(),
        )],
        orphans: None,
        // The fixture sends no heartbeats, so on a busy machine it could be taken for silent first.
        limits: WorkerLimits {
            heartbeat_timeout: LIMIT,
            ..WorkerLimits::default()
        },
        ..options(Arc::new(launcher()), roots, logger)
    });
    let before = resident_bytes(std::process::id()).expect("a reading");
    let job = plan_job("job-1", vec![copy()]);
    let mut started = pool.start(request(&job)).expect("the worker starts");
    let last = tokio::time::timeout(LIMIT, async {
        let mut last = None;
        while let Some(event) = started.events.recv().await {
            last = Some(event);
        }
        last
    });
    let last = last.await.expect("the worker ends");
    assert_event!(
        last,
        WorkerEvent::Exited {
            reason: WorkerExitReason::Crashed,
            ..
        }
    );
    // The worker's memory was its own: this process did not grow with it.
    let after = resident_bytes(std::process::id()).expect("a reading");
    assert!(after.saturating_sub(before) < 32 << 20);
}

#[test]
fn a_worker_that_runs_out_of_memory_is_a_crash_without_harm_to_this_process() {
    let output = run_alone("workers::real_processes::a_worker_runs_out_of_memory");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{errors}");
}

#[tokio::test]
async fn an_orphan_is_found_by_its_entry_and_its_job_and_killed() {
    let entry = fixture("echo-child.mjs");
    let spec = ProcessSpec {
        program: Program::Node {
            entry: entry.clone(),
            runtime_args: vec!["--conditions=@fdash-app/source".to_owned()],
            permissions: None,
        },
        args: vec!["--fdash-job=orphan-test".to_owned()],
        env: Vec::new(),
        same_group: false,
    };
    let mut started = launcher().spawn(&spec).expect("the process starts");
    let first = started.events.recv().await;
    assert!(matches!(first, Some(LinkEvent::Message(..))), "{first:?}");
    let jobs = |id: &str| [JobId::parse(id).expect("an id")].into_iter().collect();
    let orphans = RunningOrphans::new(entry);
    assert_eq!(orphans.kill_workers(jobs("another")).await, [0; 0]);
    let elsewhere = RunningOrphans::new("/other.js");
    assert_eq!(elsewhere.kill_workers(jobs("orphan-test")).await, [0; 0]);

    let killed = orphans.kill_workers(jobs("orphan-test")).await;
    assert_eq!(killed, [started.process.pid()]);
    let status = tokio::time::timeout(LIMIT, async {
        loop {
            if let Some(LinkEvent::Exited(status)) = started.events.recv().await {
                return status;
            }
        }
    });
    // Windows knows no signals of others.
    let expected = if cfg!(windows) {
        ExitStatus::Code(1)
    } else {
        ExitStatus::Signal("SIGKILL".to_owned())
    };
    assert_eq!(status.await.expect("the process ends"), expected);
}
