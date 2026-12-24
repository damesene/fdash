//! No counterpart: the Node core has no limit for log lines that wait to be stored.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use fdash_application::RestartJobs as _;
use fdash_application::ports::{
    Held, JobLogEntry, LogLevel, WaitingLines, WorkerEvent, WorkerLogLine,
};
use fdash_domain::{Job, JobStatus};
use fdash_json::{Json, JsonObject};
use futures_util::FutureExt as _;
use tokio::sync::oneshot;

use super::support::{LIMITS, TestJobs, copying, succeeded};

/// Lines that may wait.
const BOUND: usize = 500;

/// Says line `number`, which counts one in `memory`.
fn say(test: &TestJobs, job: &Job, number: usize, memory: &Arc<AtomicUsize>) {
    let line = WorkerLogLine {
        entry: JobLogEntry {
            ts: i64::try_from(number).unwrap(),
            level: LogLevel::Info,
            message: format!("line {number}").as_str().into(),
        },
        fields: JsonObject::default(),
        held: Held::new(memory, 1),
    };
    test.worker(job).log(line);
}

fn stored(test: &TestJobs, job: &Job) -> Vec<String> {
    let lines = test.store.logs_of(&job.id).into_iter();
    lines
        .map(|line| line.message.to_string_lossy().into_owned())
        .collect()
}

fn lines(numbers: std::ops::RangeInclusive<usize>) -> Vec<String> {
    numbers.map(|number| format!("line {number}")).collect()
}

/// A job whose first line is being stored until the sender is used.
fn with_a_slow_store(memory: &Arc<AtomicUsize>) -> (TestJobs, Job, oneshot::Sender<()>) {
    let test = TestJobs::new(LIMITS);
    let job = copying("j1");
    test.submit(&[&job]);
    let (go_on, slow) = oneshot::channel();
    test.store.before_storing_logs(slow.map(drop).boxed());
    say(&test, &job, 1, memory);
    test.tasks.settle();
    (test, job, go_on)
}

#[test]
fn a_line_counts_until_the_store_has_it() {
    let memory = Arc::<AtomicUsize>::default();
    let (test, job, go_on) = with_a_slow_store(&memory);
    assert_eq!(stored(&test, &job), [""; 0]);
    assert_eq!(memory.load(Ordering::Relaxed), 1);
    go_on.send(()).unwrap();
    test.tasks.settle();
    assert_eq!(stored(&test, &job), lines(1..=1));
    assert_eq!(memory.load(Ordering::Relaxed), 0);
}

#[test]
fn a_flood_of_lines_keeps_the_newest_says_how_many_are_missing_and_goes_on() {
    let memory = Arc::<AtomicUsize>::default();
    let (test, job, go_on) = with_a_slow_store(&memory);
    for number in 2..=10_000 {
        say(&test, &job, number, &memory);
    }
    test.tasks.settle();
    // The one that is being stored and those that wait.
    assert_eq!(memory.load(Ordering::Relaxed), 1 + BOUND);
    go_on.send(()).unwrap();
    test.tasks.settle();
    assert_eq!(memory.load(Ordering::Relaxed), 0);

    let note = "Log lines dropped, because they came faster than they could be stored: 9499";
    let mut expected = lines(1..=1);
    expected.push(note.to_owned());
    expected.extend(lines(9_501..=10_000));
    assert_eq!(stored(&test, &job), expected);
    let entries = test.store.logs_of(&job.id);
    assert_eq!((entries[1].ts, entries[1].level), (9_501, LogLevel::Warn));

    say(&test, &job, 10_001, &memory);
    test.succeed(&job);
    assert_eq!(test.status(&job), JobStatus::Succeeded);
    assert_eq!(stored(&test, &job).last().unwrap(), "line 10001");
    assert_eq!(stored(&test, &job).len(), expected.len() + 1);
}

#[test]
fn as_many_lines_as_may_wait_are_all_stored_before_the_job_ends() {
    let memory = Arc::<AtomicUsize>::default();
    let (test, job, go_on) = with_a_slow_store(&memory);
    for number in 2..=BOUND {
        say(&test, &job, number, &memory);
    }
    test.worker(&job).emit(succeeded());
    say(&test, &job, BOUND + 1, &memory);
    test.succeed(&job);
    assert_eq!(test.status(&job), JobStatus::Running);
    go_on.send(()).unwrap();
    test.tasks.settle();
    assert_eq!(stored(&test, &job), lines(1..=BOUND + 1));
    assert_eq!(test.status(&job), JobStatus::Succeeded);
}

#[test]
fn lines_of_a_worker_that_a_restart_stops_are_stored() {
    let memory = Arc::<AtomicUsize>::default();
    let test = TestJobs::new(LIMITS);
    let job = copying("j1");
    test.submit(&[&job]);
    say(&test, &job, 1, &memory);
    let last = WorkerLogLine {
        entry: JobLogEntry {
            ts: 2,
            level: LogLevel::Info,
            message: "line 2".into(),
        },
        fields: JsonObject::default(),
        held: Held::default(),
    };
    let waiting = WaitingLines::default();
    assert!(waiting.push(last));
    let last = WorkerEvent::Log(waiting);
    test.worker(&job).last_events.push(last);
    test.run(test.coordinator.interrupt_running());
    assert_eq!(stored(&test, &job), lines(1..=2));
    assert_eq!(test.status(&job), JobStatus::Interrupted);
}

#[test]
fn the_fields_of_a_line_never_replace_the_job_id_in_the_log_of_the_server() {
    let test = TestJobs::new(LIMITS);
    let job = copying("j1");
    test.submit(&[&job]);
    let Json::Object(fields) = Json::parse(r#"{"jobId":"forged","n":1}"#).unwrap() else {
        panic!("an object");
    };
    let line = WorkerLogLine {
        entry: JobLogEntry {
            ts: 1,
            level: LogLevel::Warn,
            message: "careful".into(),
        },
        fields,
        held: Held::default(),
    };
    test.worker(&job).log(line);
    test.tasks.settle();
    let record = test.logger.records.all().pop().unwrap();
    assert_eq!(
        (&*record.message, record.level),
        ("careful", LogLevel::Warn)
    );
    let fields = Json::Object(record.fields).to_text();
    assert_eq!(fields, r#"{"jobId":"j1","n":1}"#);
}
