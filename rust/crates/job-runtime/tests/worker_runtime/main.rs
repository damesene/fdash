//! A worker as its supervisor sees it: by messages alone.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::panic,
    clippy::unwrap_used,
    reason = "a test waits for a heartbeat and fails with a panic"
)]

mod plans;
mod plugin_downloads;
mod plugin_tasks;
mod scripted_sandbox;
mod supervisor;
mod text_scans;

use std::sync::Arc;

use fdash_adapters::vfs::FileCallWatch;
use fdash_application::ports::{BlockingRoots, BlockingVfs as _, ListOptions};
use fdash_application::testing::{FakeClock, InMemoryVfs, test_path};
use fdash_contracts::{Json, WORKER_PROTOCOL_VERSION, WorkerRoot};
use fdash_domain::DomainError;
use fdash_job_runtime::worker_runtime::{RootSource, WorkerExit};

use supervisor::{Supervisor, field, text, type_of, types_of};

const ROOTS: &str = r#"[{"id":"media","capabilities":{"writable":true,"caseSensitive":true,"supportsSymlinks":false,"supportsPosixPermissions":false},"provider":{"type":"local","osPath":"/unused"}}]"#;

fn start(job: &str, version: u64) -> String {
    format!(
        r#"{{"type":"start","protocolVersion":{version},"job":{job},"heartbeatIntervalMs":2000,"synchronousFileCalls":true}}"#
    )
}

fn start_job(job: &str) -> String {
    start(job, WORKER_PROTOCOL_VERSION)
}

/// A plan job; `more` are further fields of it.
fn plan_job(operations: &str, streams: &str, steps: &str, more: &str) -> String {
    format!(
        r#"{{"kind":"plan","id":"j1","attempt":1,"plan":{{"id":"p1","title":"Copy","origin":{{"kind":"core"}},"operations":{operations},"conflictPolicy":"ask","requiresConfirmation":false}},"roots":{ROOTS},"writeFileStreams":{streams},"fileEdits":[],"plugins":[],"recordedSteps":{steps},"verifyCrossDeviceMoveWithChecksum":false{more}}}"#
    )
}

fn cleanup_job() -> String {
    format!(
        r#"{{"kind":"cleanup","id":"cleanup-1","attempt":1,"roots":{ROOTS},"jobs":[{{"jobId":"old","places":[{{"dir":{{"rootId":"media","segments":["out"]}},"deep":false}}],"files":[{{"rootId":"media","segments":["left",".fdash-partial-old-4"]}}]}}]}}"#
    )
}

fn result_of(messages: &[Json]) -> (&str, Option<&str>) {
    let last = messages.last().expect("a message");
    assert_eq!(type_of(last), "result");
    let status = text(last, &["status"]).expect("a status");
    (status, text(last, &["error", "code"]))
}

#[test]
fn announces_readiness_with_its_protocol_version_and_ends_with_the_link() {
    let mut supervisor = Supervisor::new();
    let ready = supervisor.next().expect("a message");
    assert_eq!(type_of(&ready), "ready");
    let version = Json::from(u32::try_from(WORKER_PROTOCOL_VERSION).unwrap());
    assert_eq!(field(&ready, &["protocolVersion"]), Some(&version));
    supervisor.disconnect();
    assert_eq!(supervisor.end(), (vec![], WorkerExit::Completed));
}

#[test]
fn ends_with_a_protocol_error_after_a_message_it_does_not_understand() {
    let unasked = r#"{"type":"recordedSteps","steps":[],"more":false}"#;
    let incomplete = format!(r#"{{"type":"start","protocolVersion":{WORKER_PROTOCOL_VERSION}}}"#);
    let unreadable = plan_job("[]", "[]", r#"[{"ref":"\ud800","status":"done"}]"#, "");
    for message in [unasked, &incomplete, &start_job(&unreadable)] {
        let supervisor = Supervisor::new();
        supervisor.send(message);
        let (messages, exit) = supervisor.end();
        assert_eq!(types_of(&messages), ["ready", "log"], "{message}");
        assert_eq!(text(&messages[1], &["level"]), Some("error"));
        assert_eq!(exit, WorkerExit::ProtocolError);
    }
}

#[test]
fn refuses_a_second_start() {
    let supervisor = Supervisor::new();
    let steps = plan_job("[]", "[]", "[]", r#","moreRecordedSteps":true"#);
    supervisor.send(&start_job(&steps));
    supervisor.send(&start_job(&steps));
    let (messages, exit) = supervisor.end();
    assert_eq!(types_of(&messages), ["ready", "nextRecordedSteps", "log"]);
    assert_eq!(exit, WorkerExit::ProtocolError);
}

#[test]
fn fails_a_job_from_a_supervisor_of_another_protocol_version_as_incompatible() {
    let supervisor = Supervisor::new();
    let other = WORKER_PROTOCOL_VERSION + 1;
    supervisor.send(&start(&plan_job("[]", "[]", "[]", ""), other));
    let (messages, exit) = supervisor.end();
    assert_eq!(result_of(&messages), ("failed", Some("UNSUPPORTED")));
    // The same detail types as the pool reports when it notices the mismatch (R-B5).
    let detail = |name| text(&messages[1], &["error", "details", name]).map(str::to_owned);
    assert_eq!(
        detail("reason").as_deref(),
        Some("incompatibleWorkerProtocol")
    );
    assert_eq!(
        detail("workerVersion"),
        Some(WORKER_PROTOCOL_VERSION.to_string())
    );
    assert_eq!(detail("serverVersion"), Some(other.to_string()));
    assert_eq!(exit, WorkerExit::ProtocolError);
}

#[test]
fn confirms_a_cancel_that_arrives_before_the_job_runs() {
    let waiting = plan_job("[]", "[]", "[]", r#","moreRecordedSteps":true"#);
    for before in [None, Some(start_job(&waiting))] {
        let supervisor = Supervisor::new();
        if let Some(message) = &before {
            supervisor.send(message);
        }
        supervisor.send(r#"{"type":"cancel","reason":"user"}"#);
        let (messages, exit) = supervisor.end();
        assert_eq!(result_of(&messages), ("cancelled", None));
        assert_eq!(exit, WorkerExit::Completed);
    }
}

#[test]
fn fails_a_write_file_operation_whose_content_is_not_as_announced() {
    // SHA-256 of "hello".
    let digest = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    let write = format!(
        r#"[{{"type":"writeFile","path":{{"rootId":"media","segments":["out","movie.nfo"]}},"size":5,"sha256":"{digest}"}}]"#
    );
    for (content, has_stream) in [("world", true), ("hello!", true), ("hello", false)] {
        let supervisor = Supervisor::new();
        let mut stream = supervisor.open_stream();
        let id = stream.id();
        let streams = if has_stream {
            format!(r#"[{{"operationIndex":0,"stream":{id}}}]"#)
        } else {
            "[]".to_owned()
        };
        supervisor.send(&start_job(&plan_job(&write, &streams, "[]", "")));
        // The worker may have refused the job already, and then the link is closed.
        let _sent = stream.write_blocking(content.into());
        let _ended = stream.end_blocking();
        let media = Arc::clone(&supervisor.media);
        let (messages, _) = supervisor.end();
        let expected = ("failed", Some("PROTOCOL_ERROR"));
        assert_eq!(result_of(&messages), expected, "{content}");
        assert!(!media.exists("/out/movie.nfo"));
    }
}

#[test]
fn removes_partial_files_of_interrupted_jobs_in_a_cleanup_job() {
    let supervisor = Supervisor::new();
    let media = Arc::clone(&supervisor.media);
    media
        .seed_file("/out/.fdash-partial-old-3", "half")
        .seed_file("/out/.fdash-partial-other-3", "keep")
        .seed_file("/left/.fdash-partial-old-4", "known")
        .seed_file("/left/.fdash-partial-old-5", "keep");
    supervisor.send(&start_job(&cleanup_job()));
    let (messages, exit) = supervisor.end();
    assert_eq!(types_of(&messages), ["ready", "log", "result"]);
    let fields = |name| field(&messages[1], &["fields", name]).cloned();
    assert_eq!(fields("interruptedJobId"), Some("old".into()));
    assert_eq!(fields("removed"), Some(2.into()));
    assert!(!media.exists("/left/.fdash-partial-old-4"));
    assert!(media.exists("/left/.fdash-partial-old-5"));
    assert_eq!(result_of(&messages), ("succeeded", None));
    let folder = test_path("/media/out");
    let left = media.list(&folder, &ListOptions::default()).unwrap();
    let names: Vec<_> = left.entries.iter().map(|entry| entry.path.name()).collect();
    assert_eq!(names, [test_path("/media/.fdash-partial-other-3").name()]);
    assert_eq!(exit, WorkerExit::Completed);
}

#[test]
fn fails_a_plugin_task_as_unsupported_when_the_worker_cannot_start_sandboxes() {
    let supervisor = Supervisor::new();
    supervisor.send(&start_job(
        r#"{"id":"j1","kind":"pluginTask","attempt":1,"task":{"pluginId":"p","taskName":"t","input":null},"plugin":{"id":"p","version":"1.0.0","directory":"/plugins/p","serverEntry":"server.js"},"caller":{"userId":"owner","displayName":"Owner"},"roots":[],"writableRoots":[],"network":[],"sandbox":{"entry":"/app/plugin-host.js","runtimeArgs":[],"readPaths":["/app"]},"hello":{"hostVersion":"test","apiVersions":["0.1.0"],"capabilities":["tasks"]}}"#,
    ));
    let (messages, _) = supervisor.end();
    assert_eq!(result_of(&messages), ("failed", Some("UNSUPPORTED")));
}

/// Hangs or fails while it opens the roots, which the thread of the job does.
#[derive(Debug)]
enum BadRoots {
    /// Hangs in a watched call as long as its peer lives.
    Hang(std::sync::Mutex<std::sync::mpsc::Receiver<()>>),
    Panic,
}

impl RootSource for BadRoots {
    fn open(
        &self,
        _roots: &[WorkerRoot],
        calls: Option<Arc<FileCallWatch>>,
    ) -> Result<Arc<dyn BlockingRoots>, DomainError> {
        match self {
            Self::Hang(peer) => {
                let peer = peer.lock().unwrap();
                let calls = calls.expect("calls are watched");
                calls.watched(|| peer.recv()).expect("the first call ends");
                calls
                    .watched(|| peer.recv())
                    .expect_err("the peer went away");
                panic!("The link is gone");
            }
            Self::Panic => panic!("Simulated"),
        }
    }
}

fn supervisor_of(roots: BadRoots) -> Supervisor {
    let media = InMemoryVfs::new(&test_path("/media"), Arc::new(FakeClock::default()));
    Supervisor::with_roots(Arc::new(media), Arc::new(roots))
}

#[test]
fn a_bug_fails_the_job_and_says_why() {
    let supervisor = supervisor_of(BadRoots::Panic);
    supervisor.send(&start_job(&cleanup_job()));
    let (messages, exit) = supervisor.end();
    assert_eq!(result_of(&messages), ("failed", Some("IO_ERROR")));
    let reason = text(&messages[1], &["error", "details", "reason"]);
    assert_eq!(reason, Some("Simulated"));
    assert_eq!(exit, WorkerExit::Completed);
}

#[test]
fn the_heartbeat_stops_while_a_watched_call_hangs() {
    let (call, peer) = std::sync::mpsc::channel();
    let mut supervisor = supervisor_of(BadRoots::Hang(peer.into()));
    let message = start_job(&cleanup_job());
    supervisor.send(&message.replace("2000", "20"));
    // At most one beat falls into the first call; then it says nothing until that ends.
    assert_eq!(types_of(&supervisor.until("ready")), ["ready"]);
    let silence = std::time::Duration::from_millis(200);
    std::thread::sleep(silence);
    call.send(()).unwrap();
    std::thread::sleep(silence);
    drop(call);
    let (messages, _) = supervisor.end();
    let beats = types_of(&messages);
    let beats = beats.iter().filter(|name| *name == "heartbeat").count();
    assert!((1..=4).contains(&beats), "{beats} heartbeats");
}
