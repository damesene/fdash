//! Counterpart of `apps/worker/src/file-calls.process.test.ts`: a real worker with thousands of files,
//! driven without a server. Its disks `forbidden` and `slow` prove that Node changes to asynchronous calls,
//! which a Rust worker does not have; what the setting `jobs.synchronousFileCalls` changes for a job shows
//! `tooling/conformance/src/fault-cases/slow-call.conformance.ts`.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::panic,
    clippy::unwrap_used,
    reason = "tests start processes, make files and end where their own setup is wrong"
)]

use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

use fdash_adapters::process::ChildProcessLauncher;
use fdash_application::ports::{
    KillSignal, LinkEvent, ProcessLauncher as _, ProcessSpec, Program, StartedProcess,
};
use fdash_contracts::{
    Contract as _, SupervisorToWorker, WORKER_PROTOCOL_VERSION, WorkerToSupervisor,
    WorkerToSupervisorResultStatus,
};
use fdash_json::Json;

const FILES: usize = 3_000;

struct Worker(StartedProcess);

impl Drop for Worker {
    fn drop(&mut self) {
        self.0.process.kill(KillSignal::Kill);
    }
}

impl Worker {
    /// Starts a worker on the root `media` and gives it one operation.
    fn start(media: &Path, operation: &str) -> Self {
        let launcher = ChildProcessLauncher::new("node".into(), std::env::vars_os().collect());
        let started = launcher.spawn(&ProcessSpec {
            program: Program::Executable(env!("CARGO_BIN_EXE_fdash-server").to_owned()),
            args: vec!["--fdash-job=job-1".to_owned()],
            env: Vec::new(),
            same_group: false,
        });
        let mut worker = Self(started.expect("it starts"));
        assert_eq!(worker.next(), WorkerToSupervisor::Ready);
        let os_path = Json::from(media.to_str().expect("text")).to_text();
        worker.send(&format!(
            r#"{{"type":"start","protocolVersion":{WORKER_PROTOCOL_VERSION},"heartbeatIntervalMs":20,
            "synchronousFileCalls":true,"job":{{"kind":"plan","id":"job-1","attempt":1,"plan":{{
            "id":"plan-1","title":"Test","origin":{{"kind":"core"}},"operations":[{operation}],
            "conflictPolicy":"ask","requiresConfirmation":false}},"writeFileStreams":[],"roots":[{{
            "id":"media","capabilities":{{"writable":true,"caseSensitive":{},"supportsSymlinks":true,
            "supportsPosixPermissions":{}}},"provider":{{"type":"local","osPath":{os_path}}}}}],
            "plugins":[],"recordedSteps":[],"verifyCrossDeviceMoveWithChecksum":false}}}}"#,
            cfg!(target_os = "linux"),
            !cfg!(windows),
        ));
        worker
    }

    /// Sends a message, which must be one of the protocol, on a line of its own as the link needs it.
    fn send(&self, message: &str) {
        let message = Json::parse(message).expect("JSON");
        let line = message.to_text();
        SupervisorToWorker::parse(message).expect("a valid message");
        self.0.process.send(line);
    }

    /// The next message. Like a server it lets begun steps go on.
    fn next(&mut self) -> WorkerToSupervisor {
        loop {
            match self.0.events.blocking_recv() {
                Some(LinkEvent::Message(message, _)) => {
                    let message = WorkerToSupervisor::parse(message).expect("a valid message");
                    if let WorkerToSupervisor::StepsIntended(intended) = &message {
                        let batch = intended.batch;
                        self.send(&format!(r#"{{"type":"intentsRecorded","batch":{batch}}}"#));
                    }
                    return message;
                }
                Some(LinkEvent::Stream(_)) => {}
                event => panic!("the worker ended without a result: {event:?}"),
            }
        }
    }
}

fn seed() -> tempfile::TempDir {
    let media = tempfile::tempdir().expect("a folder");
    fs::create_dir(media.path().join("in")).unwrap();
    for index in 0..FILES {
        let file = media.path().join("in").join(format!("f{index:05}"));
        fs::write(file, format!("content {index}")).unwrap();
    }
    media
}

#[test]
fn heartbeats_go_on_while_thousands_of_files_are_deleted() {
    let media = seed();
    let delete = r#"{"type":"delete","path":{"rootId":"media","segments":["in"]}}"#;
    let mut worker = Worker::start(media.path(), delete);
    let mut began = None;
    let mut heartbeats = 0;
    let result = loop {
        match worker.next() {
            // A delete is one step.
            WorkerToSupervisor::StepStarted(_) => began = Some(Instant::now()),
            WorkerToSupervisor::Heartbeat(_) if began.is_some() => heartbeats += 1,
            WorkerToSupervisor::Result(result) => break result,
            _ => {}
        }
    };
    let took = began.expect("the step began").elapsed();
    assert_eq!(result.status, WorkerToSupervisorResultStatus::Succeeded);
    assert!(!media.path().join("in").exists());
    // Due every 20 ms; a tenth of that proves them on the busiest machine.
    let least = (took.as_millis() / 200).max(2);
    assert!(heartbeats >= least, "{heartbeats} heartbeats in {took:?}");
}

#[test]
fn a_copy_of_many_small_files_is_cancelled_at_once() {
    let media = seed();
    let copy = r#"{"type":"copy","from":{"rootId":"media","segments":["in"]},
        "to":{"rootId":"media","segments":["out"]}}"#;
    let mut worker = Worker::start(media.path(), copy);
    while !matches!(worker.next(), WorkerToSupervisor::StepsDone(_)) {}
    worker.send(r#"{"type":"cancel","reason":"test"}"#);
    let cancelled = Instant::now();
    let result = loop {
        if let WorkerToSupervisor::Result(result) = worker.next() {
            break result;
        }
    };
    assert!(cancelled.elapsed() < Duration::from_secs(1));
    assert_eq!(result.status, WorkerToSupervisorResultStatus::Cancelled);
    let copied = fs::read_dir(media.path().join("out")).unwrap();
    let copied: Vec<_> = copied
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    assert!(copied.len() < FILES);
    let partial = copied.iter().filter(|name| name.starts_with(".fdash-"));
    assert_eq!(partial.count(), 0);
}
