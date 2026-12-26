//! What a worker is sent, and what its messages become.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use async_trait::async_trait;
use fdash_application::ports::{
    ExitStatus, KillSignal, LinkEvent, LogLevel, RecordedStepPage, RecordedStepPageRequest,
    RecordedStepSource, WorkerEvent, WorkerExitReason, WorkerPool as _, WorkerResult,
};
use fdash_application::testing::{Recording, recorded_steps_of, test_path};
use fdash_application::{Answer, JobAnswer};
use fdash_contracts::{MAX_LINK_MESSAGE_BYTES, RECORDED_STEPS_PAGE_SIZE, WORKER_PROTOCOL_VERSION};
use fdash_domain::{
    ConflictResolution, DomainError, DomainErrorCode, FileContent, FolderChange, JobResult,
    Operation, Plan, StepRef,
};
use fdash_json::Json;

use super::harness::{PARTIAL, Setup, plan_job, request};
use crate::fake_process::{advance, assert_event, ready, run_alone, seconds, settle};

const DONE: &str = r#"{"type":"stepsDone","steps":[{"seq":1,"operationIndex":0,"ref":"0:a","status":"done","bytes":1}]}"#;

fn step_started(step: &str, partial: &str) -> String {
    format!(r#"{{"type":"stepStarted","ref":"{step}","partial":{partial}}}"#)
}

fn second_partial() -> String {
    PARTIAL.replace("job-1-1", "job-1-2")
}

#[tokio::test(start_paused = true)]
async fn the_worker_gets_its_job_marker_and_its_job_after_ready() {
    let setup = Setup::new();
    let worker = setup.start();
    let spec = setup.launcher.specs.all().remove(0);
    assert_eq!(spec.args, ["--fdash-job=job-1"]);
    assert_eq!(spec.env, [("TZ".to_owned(), "UTC".to_owned())]);
    assert!(!spec.same_group);
    settle().await;
    assert_eq!(worker.process.messages(), [""; 0]);
    worker.process.ready();
    settle().await;
    let [start] = worker.process.messages().try_into().expect("one message");
    for part in [
        r#"{"type":"start","#,
        r#""job":{"kind":"plan","id":"job-1","attempt":1,"#,
        r#""roots":[{"id":"media","#,
        r#""osPath":"/data/media""#,
        r#""recordedSteps":[]"#,
        r#""heartbeatIntervalMs":2000"#,
        r#""synchronousFileCalls":true"#,
    ] {
        assert!(start.contains(part), "{part} in {start}");
    }
    assert!(!start.contains("moreRecordedSteps"));
    assert!(!start.contains(r#""disk""#));
}

#[tokio::test(start_paused = true)]
async fn a_worker_learns_the_number_of_the_disk_its_job_is_for() {
    let mut setup = Setup::new();
    let media = test_path("/media").root_id().clone();
    setup.job.disks = vec![(media, 305_419_896)];
    let worker = setup.start();
    worker.process.ready();
    settle().await;
    let [start] = worker.process.messages().try_into().expect("one message");
    let root = r#""osPath":"/data/media","disk":305419896}"#;
    assert!(start.contains(root), "{start}");
}

#[tokio::test(start_paused = true)]
async fn the_content_of_new_files_goes_on_streams_and_never_in_a_message() {
    let setup = Setup::new();
    let write = |path: &str, content: &str| Operation::WriteFile {
        path: test_path(path),
        content: FileContent::new(content.as_bytes()),
    };
    let folder = Operation::Mkdir {
        path: test_path("/media/out/extras"),
    };
    let operations = vec![
        write("/media/out/movie.nfo", "<movie/>"),
        folder,
        write("/media/out/empty.txt", ""),
    ];
    let worker = setup.start_request(request(&plan_job("job-1", operations)));
    worker.process.ready();
    settle().await;
    let mut contents = Vec::new();
    let mut start = String::new();
    for event in worker.process.received() {
        match event {
            LinkEvent::Message(message, _) => start = message.to_text(),
            LinkEvent::Stream(mut stream) => {
                let mut content = Vec::new();
                while let Some(chunk) = stream.next().await {
                    content.extend(chunk.expect("the stream goes on"));
                }
                contents.push((stream.id(), content));
            }
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(contents, [(1, b"<movie/>".to_vec()), (2, Vec::new())]);
    let streams =
        r#""writeFileStreams":[{"operationIndex":0,"stream":1},{"operationIndex":2,"stream":2}]"#;
    assert!(start.contains(streams), "{start}");
    // The SHA-256 of `<movie/>`, from Node.
    let digest = "87d3be25624a99aed77355e6ea22e16a05b73a9a002ad03b8faf592fd017e7ff";
    assert!(
        start.contains(&format!(r#""size":8,"sha256":"{digest}""#)),
        "{start}"
    );
    assert!(
        !start.contains("PG1vdmllLz4="),
        "the content is not in the message"
    );
}

/// Counts the pages read from another source.
#[derive(Debug)]
struct Counted(Arc<dyn RecordedStepSource>, Recording<()>);

#[async_trait]
impl RecordedStepSource for Counted {
    async fn page(&self, page: RecordedStepPageRequest) -> Result<RecordedStepPage, DomainError> {
        self.1.push(());
        self.0.page(page).await
    }
}

#[tokio::test(start_paused = true)]
async fn recorded_steps_come_page_by_page_as_the_worker_asks() {
    let setup = Setup::new();
    let size = usize::try_from(RECORDED_STEPS_PAGE_SIZE).expect("a small page");
    let mut refs: Vec<String> = (0..size + 5).map(|index| format!("0:f{index}")).collect();
    let steps = refs.iter().cloned().map(StepRef::from_recorded);
    let reads = Recording::default();
    let mut asked = request(&setup.job);
    asked.recorded_steps = Arc::new(Counted(recorded_steps_of(steps), reads.clone()));
    let mut worker = setup.start_request(asked);
    settle().await;
    assert_eq!(reads.len(), 0);
    worker.process.ready();
    settle().await;
    // Keyset order is the refs' order as text, not the order they were done in.
    refs.sort();
    let done = |refs: &[String]| {
        let steps = refs
            .iter()
            .map(|step| format!(r#"{{"ref":"{step}","status":"done"}}"#));
        steps.collect::<Vec<_>>().join(",")
    };
    let [start] = worker.process.messages().try_into().expect("one message");
    // The order of a step's fields is the contract's; the texts are compared without it.
    let normal = |text: &str| {
        text.replace(r#""status":"done","#, "")
            .replace(r#","status":"done""#, "")
    };
    assert!(normal(&start).contains(&normal(&done(&refs[..size]))));
    assert!(start.contains(r#""moreRecordedSteps":true"#));
    let ask = r#"{"type":"nextRecordedSteps"}"#;
    worker.process.say(ask);
    settle().await;
    let [page] = worker.process.messages().try_into().expect("one message");
    assert!(normal(&page).contains(&normal(&done(&refs[size..]))));
    assert!(page.contains(r#""more":false"#));
    assert_eq!(reads.len(), 2);
    worker.process.say(ask);
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::ProtocolError,
            ..
        }
    );
}

#[test]
fn a_plan_too_large_for_one_message_fails_its_job_before_the_start() {
    let output = run_alone("workers::supervision::a_plan_too_large");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{errors}");
}

#[tokio::test(start_paused = true)]
#[ignore = "what the test above runs, because it needs much memory, not a test"]
async fn a_plan_too_large() {
    let mut setup = Setup::new();
    let plan = Arc::unwrap_or_clone(setup.job.plan.take().expect("a plan"));
    let title = "x".repeat(usize::try_from(MAX_LINK_MESSAGE_BYTES).expect("a size"));
    setup.job.plan = Some(Arc::new(Plan {
        title: title.into(),
        ..plan
    }));
    let mut worker = setup.start();
    worker.process.ready();
    settle().await;
    assert_eq!(worker.process.messages().len(), 0);
    let events = worker.events().await;
    let [
        WorkerEvent::Result(WorkerResult::Failed {
            error: Some(error), ..
        }),
        WorkerEvent::Exited { .. },
    ] = events.as_slice()
    else {
        panic!("{} events", events.len());
    };
    assert_eq!(error.code, DomainErrorCode::Unsupported);
    assert!(error.message.contains("too large"), "{}", error.message);
}

#[derive(Debug)]
struct BrokenStore;

#[async_trait]
impl RecordedStepSource for BrokenStore {
    async fn page(&self, _: RecordedStepPageRequest) -> Result<RecordedStepPage, DomainError> {
        let message = "The job database could not be used";
        Err(DomainError::new(DomainErrorCode::IoError, message))
    }
}

#[tokio::test(start_paused = true)]
async fn a_page_that_cannot_be_read_fails_the_job_and_kills_the_worker() {
    let setup = Setup::new();
    let mut asked = request(&setup.job);
    asked.recorded_steps = Arc::new(BrokenStore);
    let mut worker = setup.start_request(asked);
    worker.process.ready();
    let events = worker.events().await;
    assert_event!(
        events.first(),
        WorkerEvent::Result(WorkerResult::Failed { error: Some(error), .. }) if error.code == DomainErrorCode::IoError
    );
    assert_event!(events.last(), WorkerEvent::Exited { .. });
    assert_eq!(worker.process.messages(), [""; 0]);
    assert_eq!(worker.process.signals.all(), [KillSignal::Kill]);
}

#[tokio::test(start_paused = true)]
async fn a_log_line_counts_until_it_is_stored() {
    let setup = Setup::new();
    let mut worker = setup.start();
    let memory = Arc::<AtomicUsize>::default();
    let line = r#"{"type":"log","level":"info","message":"again"}"#;
    worker.process.say_counted(line, &memory);
    worker
        .process
        .say_counted(r#"{"type":"heartbeat","ts":1}"#, &memory);
    let mut events = worker.events().await;
    let Some(WorkerEvent::Log(lines)) = events.pop() else {
        panic!("{events:?}");
    };
    let lines = lines.take();
    assert_eq!(memory.load(Ordering::Relaxed), 1);
    drop(lines);
    assert_eq!(memory.load(Ordering::Relaxed), 0);
}

#[tokio::test(start_paused = true)]
async fn checked_events_are_passed_on_and_the_exit_comes_after_the_result() {
    let setup = Setup::new();
    let mut worker = setup.start();
    for message in [
        r#"{"type":"progress","progress":{"phase":"working","bytesDone":1,"itemsDone":0}}"#,
        &step_started("0:a", PARTIAL),
        DONE,
        r#"{"type":"log","level":"warn","message":"careful"}"#,
        r#"{"type":"result","status":"succeeded","result":{"itemsSkipped":1}}"#,
    ] {
        worker.process.say(message);
    }
    let events: [WorkerEvent; 5] = worker.events().await.try_into().expect("five events");
    let [progress, started, done, log, result] = &events;
    assert_event!(Some(progress), WorkerEvent::Progress(progress) if progress.bytes_done == 1);
    assert_event!(Some(started), WorkerEvent::StepStarted { step_ref, current: None } if step_ref.as_str() == "0:a");
    assert_event!(Some(done), WorkerEvent::StepsDone(steps) if steps.len() == 1);
    assert_event!(Some(log), WorkerEvent::Log(lines) if matches!(&*lines.take(), [line] if line.entry.level == LogLevel::Warn && line.entry.ts == 1));
    let expected = JobResult {
        items_skipped: Some(1),
        ..JobResult::default()
    };
    assert_event!(
        Some(result),
        WorkerEvent::Result(WorkerResult::Succeeded { result: Some(result), plugin_output: None }) if *result == expected
    );
    worker.process.exit(ExitStatus::Code(0));
    let events = worker.events().await;
    assert_eq!(events.len(), 1);
    assert_event!(
        events.last(),
        WorkerEvent::Exited { reason: WorkerExitReason::Completed, status: ExitStatus::Code(0), left_files } if left_files.is_empty()
    );
}

#[tokio::test(start_paused = true)]
async fn a_worker_that_breaks_the_protocol_is_killed() {
    let foreign = [
        r#"{"rootId":"media","segments":["a.txt"]}"#,
        r#"{"rootId":"media","segments":["out",".fdash-partial-job-2-1"]}"#,
        r#"{"rootId":"other","segments":[".fdash-partial-job-1-1"]}"#,
    ];
    let foreign = foreign.map(|partial| step_started("0:", partial));
    let mut messages = vec![
        r#"{"type":"progress","progress":"lots"}"#,
        r#"{"type":"unknown"}"#,
        "7",
        r#"{"type":"nextRecordedSteps"}"#,
        r#"{"type":"download","stream":1}"#,
        r#"{"type":"storeRequest","requestId":1,"request":{"method":"settings.get"}}"#,
    ];
    messages.extend(foreign.iter().map(String::as_str));
    for message in messages {
        let setup = Setup::new();
        let mut worker = setup.start();
        worker.process.say(message);
        let events = worker.events().await;
        assert_eq!(events.len(), 1, "{message}");
        assert_event!(
            events.last(),
            WorkerEvent::Exited {
                reason: WorkerExitReason::ProtocolError,
                ..
            }
        );
        assert_eq!(worker.process.signals.all(), [KillSignal::Kill]);
    }
}

#[tokio::test(start_paused = true)]
async fn a_worker_that_breaks_its_link_is_killed() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker.process.break_link();
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::ProtocolError,
            ..
        }
    );
    assert_eq!(worker.process.signals.all(), [KillSignal::Kill]);
}

#[tokio::test(start_paused = true)]
async fn a_silent_worker_is_killed_and_the_partial_file_of_its_step_removed() {
    let setup = Setup::new();
    let mut worker = setup.start();
    setup.media.seed_file("/out/.fdash-partial-job-1-1", "half");
    worker.process.say(&step_started("0:", PARTIAL));
    settle().await;
    advance(seconds(14)).await;
    worker.process.say(r#"{"type":"heartbeat","ts":1}"#);
    settle().await;
    advance(seconds(14)).await;
    assert!(worker.process.signals.is_empty());
    advance(seconds(1)).await;
    assert_eq!(worker.process.signals.all(), [KillSignal::Kill]);
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited { reason: WorkerExitReason::Unresponsive, status: ExitStatus::Signal(signal), .. } if signal == "SIGKILL"
    );
    assert!(!setup.media.exists("/out/.fdash-partial-job-1-1"));
}

#[tokio::test(start_paused = true)]
async fn a_worker_that_died_before_it_was_taken_for_silent_has_crashed() {
    let mut worker = Setup::new().start();
    // The signal comes too late for it.
    worker.process.stuck.store(true, Ordering::SeqCst);
    settle().await;
    advance(seconds(15)).await;
    settle().await;
    assert_eq!(worker.process.signals.all(), [KillSignal::Kill]);
    worker.process.exit(ExitStatus::Code(134));
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::Crashed,
            status: ExitStatus::Code(134),
            ..
        }
    );
}

#[tokio::test(start_paused = true)]
async fn a_batch_of_earlier_steps_keeps_the_partial_file_of_the_running_one() {
    let setup = Setup::new();
    let mut worker = setup.start();
    setup
        .media
        .seed_file("/out/.fdash-partial-job-1-1", "renamed by somebody else");
    setup.media.seed_file("/out/.fdash-partial-job-1-2", "half");
    worker.process.say(&step_started("0:a", PARTIAL));
    worker.process.say(&step_started("0:b", &second_partial()));
    // The flush timer sends step a's batch while step b still writes.
    worker.process.say(DONE);
    settle().await;
    advance(seconds(15)).await;
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::Unresponsive,
            ..
        }
    );
    assert!(!setup.media.exists("/out/.fdash-partial-job-1-2"));
    assert!(
        setup.media.exists("/out/.fdash-partial-job-1-1"),
        "no longer the worker's"
    );
}

#[tokio::test(start_paused = true)]
async fn the_partial_file_a_failed_step_could_not_remove_itself_is_removed() {
    let setup = Setup::new();
    let mut worker = setup.start();
    setup.media.seed_file("/out/.fdash-partial-job-1-1", "half");
    worker.process.say(&step_started("0:", PARTIAL));
    worker.process.say(
        r#"{"type":"stepsDone","steps":[{"seq":1,"operationIndex":0,"ref":"0:","status":"failed","bytes":0,"errorCode":"PERMISSION_DENIED"}]}"#,
    );
    worker.process.say(
        r#"{"type":"result","status":"failed","error":{"code":"PERMISSION_DENIED","message":"Held"}}"#,
    );
    settle().await;
    worker.process.exit(ExitStatus::Code(0));
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::Completed,
            ..
        }
    );
    assert!(!setup.media.exists("/out/.fdash-partial-job-1-1"));
}

#[tokio::test(start_paused = true)]
async fn every_partial_file_of_a_step_not_reported_done_is_removed() {
    let setup = Setup::new();
    let mut worker = setup.start();
    setup.media.seed_file("/out/.fdash-partial-job-1-1", "one");
    setup.media.seed_file("/out/.fdash-partial-job-1-2", "two");
    worker.process.say(&step_started("0:a", PARTIAL));
    worker.process.say(&step_started("0:b", &second_partial()));
    settle().await;
    worker
        .process
        .exit(ExitStatus::Signal("SIGKILL".to_owned()));
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::Crashed,
            ..
        }
    );
    for name in ["1", "2"] {
        assert!(
            !setup
                .media
                .exists(&format!("/out/.fdash-partial-job-1-{name}"))
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_worker_of_another_protocol_version_fails_the_job_as_incompatible() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker.process.say(&ready(WORKER_PROTOCOL_VERSION + 1));
    let events = worker.events().await;
    let Some(WorkerEvent::Result(WorkerResult::Failed {
        error: Some(error), ..
    })) = events.first()
    else {
        panic!("{events:?}");
    };
    assert_eq!(error.code, DomainErrorCode::Unsupported);
    // The same detail types as the worker reports when it notices the mismatch (R-B5).
    let expected = format!(
        r#"{{"reason":"incompatibleWorkerProtocol","workerVersion":"{}","serverVersion":"{WORKER_PROTOCOL_VERSION}"}}"#,
        WORKER_PROTOCOL_VERSION + 1
    );
    let details = error
        .details
        .clone()
        .map(|details| Json::Object(details).to_text());
    assert_eq!(details, Some(expected));
    assert_event!(
        events.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::ProtocolError,
            ..
        }
    );
    assert_eq!(worker.process.messages(), [""; 0]);
    assert_eq!(worker.process.signals.all(), [KillSignal::Kill]);
}

#[tokio::test(start_paused = true)]
async fn a_second_ready_is_a_protocol_error() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker.process.ready();
    settle().await;
    assert_eq!(worker.process.messages().len(), 1);
    worker.process.ready();
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::ProtocolError,
            ..
        }
    );
    assert_eq!(worker.process.messages(), [""; 0]);
}

#[tokio::test(start_paused = true)]
async fn a_log_line_is_handed_on_with_its_fields() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker
        .process
        .say(r#"{"type":"log","level":"warn","message":"careful","fields":{"n":1}}"#);
    let mut events = worker.events().await;
    let Some(WorkerEvent::Log(lines)) = events.pop() else {
        panic!("{events:?}");
    };
    let line = lines.take().pop().expect("a line");
    assert_eq!(line.entry.message.to_string_lossy(), "careful");
    assert_eq!(Json::Object(line.fields).to_text(), r#"{"n":1}"#);
}

/// What a later undo needs of folders (ADR-0055).
#[tokio::test(start_paused = true)]
async fn the_folders_a_job_made_and_removed_are_reported() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker.process.say(concat!(
        r#"{"type":"foldersChanged","folders":[{"operationIndex":0,"path":{"rootId":"media","segments":["new"]},"#,
        r#""made":{"kind":"directory","mtimeMs":5,"identity":"local:1:2"}},"#,
        r#"{"operationIndex":1,"path":{"rootId":"media","segments":["old"]}}]}"#
    ));
    let events = worker.events().await;
    let Some(WorkerEvent::FoldersChanged(folders)) = events.last() else {
        panic!("{events:?}");
    };
    let made = matches!(&folders[0].change, FolderChange::Made(mark) if mark.mtime_ms == 5);
    assert!(made, "{folders:?}");
    assert_eq!(folders[1].operation_index, 1);
    assert_eq!(folders[1].change, FolderChange::Removed);
}

#[tokio::test(start_paused = true)]
async fn the_worker_hears_when_its_intents_are_stored_and_what_the_user_answered() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker.process.say(concat!(
        r#"{"type":"stepsIntended","batch":7,"steps":[{"operationIndex":0,"ref":"0:","#,
        r#""source":{"rootId":"media","segments":["a.txt"]},"target":{"rootId":"media","segments":["b.txt"]},"#,
        r#""intent":{"source":{"kind":"file","size":1,"mtimeMs":5,"identity":"local:1:2","born":"9"}}}]}"#
    ));
    let events = worker.events().await;
    assert_event!(
        events.last(),
        WorkerEvent::StepsIntended { batch: 7, steps } if steps[0].step_ref.as_str() == "0:"
    );
    assert_eq!(worker.process.messages(), [""; 0]);
    let handle = &worker.started.handle;
    handle.intents_recorded(7, true);
    handle.intents_recorded(8, false);
    let answer = |answer| JobAnswer {
        question_id: "q".to_owned(),
        answer,
    };
    handle.answer(answer(Answer::Choice("b".into())));
    handle.answer(answer(Answer::Conflict {
        resolution: ConflictResolution::Skip,
        apply_to_all: true,
    }));
    settle().await;
    let expected = [
        r#"{"type":"intentsRecorded","batch":7}"#,
        r#"{"type":"intentsRecorded","batch":8,"failed":true}"#,
        r#"{"type":"choice","questionId":"q","choice":"b"}"#,
        r#"{"type":"answer","questionId":"q","resolution":"skip","applyToAll":true}"#,
    ];
    assert_eq!(worker.process.messages(), expected);
}

#[tokio::test(start_paused = true)]
async fn an_exit_without_a_result_is_a_crash() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker.process.exit(ExitStatus::Code(134));
    let events = worker.events().await;
    assert_eq!(events.len(), 1);
    assert_event!(
        events.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::Crashed,
            status: ExitStatus::Code(134),
            ..
        }
    );
}

#[tokio::test(start_paused = true)]
async fn a_job_that_touches_an_unknown_root_is_refused() {
    let setup = Setup::new();
    let path = test_path("/other/x");
    let job = plan_job("job-2", vec![Operation::Delete { path }]);
    let error = setup.pool.start(request(&job)).expect_err("no such root");
    assert_eq!(error.code, DomainErrorCode::NotFound);
    assert!(setup.launcher.specs.is_empty());
}
