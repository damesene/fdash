//! The start of the server: leftover workers, and the worker that removes partial files.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_application::ports::{
    ExitStatus, JobSearch, KillSignal, LeftFiles, WorkerEvent, WorkerExitReason, WorkerPool as _,
    WorkerResult,
};
use fdash_application::testing::test_path;
use fdash_domain::{JobPhase, Operation};
use fdash_json::Json;

use super::harness::{Setup, copy, plan_job, request};
use crate::fake_process::{FakeProcess, advance, assert_event, seconds, settle};

/// A pool that cleans up after `job-1`, and the process that does it.
async fn cleaning() -> (Setup, Arc<FakeProcess>) {
    let setup = Setup::new();
    setup
        .pool
        .cleanup_orphans(std::slice::from_ref(&setup.job))
        .await;
    settle().await;
    let cleaner = setup.launcher.processes.all().remove(0);
    (setup, cleaner)
}

#[tokio::test(start_paused = true)]
async fn leftover_workers_are_killed_at_once_and_their_files_removed_by_a_worker() {
    let (setup, cleaner) = cleaning().await;
    let killed = setup.logger.records.all().remove(0);
    assert_eq!(killed.fields.get("pid"), Some(&Json::from(111)));
    let specs = setup.launcher.specs.all();
    assert_eq!(specs.len(), 1);
    assert!(specs[0].args[0].starts_with("--fdash-job=cleanup-"));

    // A resumed job waits for the cleanup worker before its own worker starts, and says so instead of
    // showing a scan that does not move (R-B1).
    let mut worker = setup.start();
    let events = worker.events().await;
    assert_eq!(setup.launcher.specs.len(), 1);
    assert_eq!(events.len(), 1);
    assert_event!(
        events.last(),
        WorkerEvent::Progress(progress)
            if progress.waiting && progress.phase == JobPhase::Scanning && progress.items_done == 0
    );

    cleaner.ready();
    settle().await;
    let [start] = cleaner.messages().try_into().expect("one message");
    for part in [
        r#""kind":"cleanup""#,
        r#""synchronousFileCalls":true"#,
        r#""roots":[{"id":"media""#,
        r#""jobs":[{"jobId":"job-1","places":["#,
        r#"{"dir":{"rootId":"media","segments":["out"]},"deep":false}"#,
        r#"{"dir":{"rootId":"media","segments":["out","a.txt"]},"deep":true}"#,
    ] {
        assert!(start.contains(part), "{part} in {start}");
    }
    cleaner.say(r#"{"type":"result","status":"succeeded"}"#);
    cleaner.exit(ExitStatus::Code(0));
    settle().await;
    let specs = setup.launcher.specs.all();
    assert_eq!(specs.len(), 2);
    assert_eq!(specs[1].args, ["--fdash-job=job-1"]);
    worker.started.handle.kill().await;
    setup.pool.cleanup_done().await;
}

#[tokio::test(start_paused = true)]
async fn a_job_started_after_the_cleanup_does_not_wait() {
    let setup = Setup::new();
    let jobs = std::slice::from_ref(&setup.job);
    let cleanup = setup.pool.cleanup_orphans(jobs).await;
    settle().await;
    let cleaner = setup.launcher.processes.all().remove(0);
    cleaner.say(r#"{"type":"result","status":"succeeded"}"#);
    cleaner.exit(ExitStatus::Code(0));
    assert!(cleanup.searched.await);
    let mut worker = setup.start();
    assert_eq!(setup.launcher.specs.len(), 2);
    assert!(worker.events().await.is_empty());
}

#[tokio::test(start_paused = true)]
async fn no_worker_starts_beside_one_of_a_previous_run_that_does_not_end() {
    let setup = Setup::new();
    setup.orphan.stuck.store(true, Ordering::SeqCst);
    let jobs = std::slice::from_ref(&setup.job);
    setup.pool.cleanup_orphans(jobs).await;
    settle().await;
    let cleaner = setup.launcher.processes.all().remove(0);
    cleaner.exit(ExitStatus::Code(0));
    settle().await;

    let mut worker = setup.start();
    for _ in 0..10 {
        settle().await;
        advance(seconds(1)).await;
    }
    assert_eq!(setup.launcher.specs.len(), 1);
    let events = worker.events().await;
    assert_eq!(events.len(), 1);
    assert_event!(events.last(), WorkerEvent::Progress(progress) if progress.waiting);
    let records = setup.logger.records.all();
    let told = records
        .iter()
        .filter(|it| it.message.contains("which does not end"));
    assert_eq!(told.count(), 1);

    setup.orphan.stuck.store(false, Ordering::SeqCst);
    for _ in 0..2 {
        advance(seconds(1)).await;
        settle().await;
    }
    let specs = setup.launcher.specs.all();
    assert_eq!(specs.len(), 2);
    assert_eq!(specs[1].args, ["--fdash-job=job-1"]);
}

#[tokio::test(start_paused = true)]
async fn files_left_by_ended_jobs_are_removed_by_a_worker_only_those_jobs_wait_for() {
    for status in ["succeeded", "failed"] {
        let setup = Setup::new();
        let left = [LeftFiles {
            job_id: setup.job.id.clone(),
            files: vec![
                test_path("/media/out/.fdash-partial-job-1-7"),
                test_path("/unplugged/out/.fdash-partial-job-1-8"),
            ],
        }];
        let play = async {
            settle().await;
            let cleaner = setup.launcher.processes.all().remove(0);
            cleaner.ready();
            settle().await;
            let [start] = cleaner.messages().try_into().expect("one message");
            let jobs = r#""jobs":[{"jobId":"job-1","places":[],"files":[{"rootId":"media","segments":["out",".fdash-partial-job-1-7"]}]}]"#;
            assert!(start.contains(jobs), "{start}");
            assert!(!start.contains("unplugged"), "{start}");
            let other = setup.start_request(request(&plan_job("job-2", vec![copy()])));
            assert_eq!(setup.launcher.specs.len(), 2);
            // The job itself runs again under its id, so it would write files of the names being removed.
            let same = setup.start();
            settle().await;
            assert_eq!(setup.launcher.specs.len(), 2);
            cleaner.say(&format!(r#"{{"type":"result","status":"{status}"}}"#));
            cleaner.exit(ExitStatus::Code(0));
            settle().await;
            assert_eq!(setup.launcher.specs.len(), 3);
            other.started.handle.kill().await;
            same.started.handle.kill().await;
        };
        let (removed, ()) = tokio::join!(setup.pool.remove_left_files(&left), play);
        assert_eq!(removed, status == "succeeded");
        let warned = setup.logger.records.all().remove(0);
        let files = warned.fields.get("files").map(Json::to_text);
        let expected = r#"["/unplugged/out/.fdash-partial-job-1-8"]"#;
        assert_eq!(files.as_deref(), Some(expected));
    }
}

#[tokio::test(start_paused = true)]
async fn files_left_in_a_root_that_is_no_longer_configured_start_no_worker() {
    let setup = Setup::new();
    let left = LeftFiles {
        job_id: setup.job.id.clone(),
        files: vec![test_path("/unplugged/out/.fdash-partial-job-1-7")],
    };
    assert!(setup.pool.remove_left_files(&[left]).await);
    assert!(setup.launcher.specs.is_empty());
}

fn copy_between(from: &str, to: &str) -> Operation {
    Operation::Copy {
        from: test_path(from),
        to: test_path(to),
    }
}

#[tokio::test(start_paused = true)]
async fn a_second_search_has_no_limit_and_one_worker_for_each_set_of_roots() {
    let setup = Setup::new();
    let copy_to = |id, to| plan_job(id, vec![copy_between("/media/a.txt", to)]);
    let jobs = [
        setup.job.clone(),
        copy_to("job-2", "/usb/a.txt"),
        copy_to("job-3", "/media/b.txt"),
        copy_to("job-4", "/unplugged/a.txt"),
    ];
    let searches = setup.pool.search_again(&jobs);
    let ids = |search: &JobSearch| search.job_ids.iter().map(ToString::to_string).collect();
    let ids: Vec<Vec<String>> = searches.iter().map(ids).collect();
    let expected = [vec!["job-1", "job-3"], vec!["job-2"], vec!["job-4"]];
    assert_eq!(ids, expected);
    let [healthy_search, dead_search, unplugged] = searches.try_into().expect("three searches");
    settle().await;
    let processes = setup.launcher.processes.all();
    let [healthy, dead] = processes.try_into().expect("two workers");
    healthy.ready();
    settle().await;
    let [start] = healthy.messages().try_into().expect("one message");
    for part in [r#""jobId":"job-1""#, r#""jobId":"job-3""#] {
        assert!(start.contains(part), "{part} in {start}");
    }
    assert_eq!(start.matches(r#""unbounded":true"#).count(), 2, "{start}");
    assert!(!start.contains("usb"), "{start}");
    healthy.say(r#"{"type":"result","status":"succeeded"}"#);
    healthy.exit(ExitStatus::Code(0));
    // Told while the other one still hangs.
    assert!(healthy_search.searched.await);
    // Nothing of a root that is no longer configured can be reached, so its search is over.
    assert!(unplugged.searched.await);
    dead.exit(ExitStatus::Signal("SIGKILL".to_owned()));
    assert!(!dead_search.searched.await);
}

#[tokio::test(start_paused = true)]
async fn two_second_searches_run_at_a_time_and_never_two_on_the_same_root() {
    let setup = Setup::new();
    let on_media = copy_between("/media/a.txt", "/media/b.txt");
    let on_usb = copy_between("/usb/a.txt", "/usb/b.txt");
    let both = plan_job("job-1", vec![on_media.clone(), on_usb.clone()]);
    let jobs = [
        plan_job("job-2", vec![on_media]),
        plan_job("job-3", vec![on_usb]),
        both.clone(),
    ];
    let searches = setup.pool.search_again(&jobs);
    let [on_media, on_usb, on_both] = searches.try_into().expect("three searches");
    // A job whose search still waits begins only after it.
    let started = setup.pool.start(request(&both)).expect("the job starts");
    settle().await;
    assert_eq!(setup.launcher.specs.len(), 2);
    let killed = || ExitStatus::Signal("SIGKILL".to_owned());
    let cleaner_of = |name: &str| {
        let specs = setup.launcher.specs.all();
        let index = specs.iter().position(|spec| spec.args[0].contains(name));
        setup
            .launcher
            .processes
            .all()
            .remove(index.expect("a worker"))
    };
    cleaner_of("cleanup-again-1").exit(killed());
    assert!(!on_usb.searched.await);
    settle().await;
    // The other one still uses a root the last one needs.
    assert_eq!(setup.launcher.specs.len(), 2);
    cleaner_of("cleanup-again-0").exit(killed());
    assert!(!on_media.searched.await);
    settle().await;
    assert_eq!(setup.launcher.specs.len(), 3);
    let cleaner = cleaner_of("cleanup-again-2");
    cleaner.say(r#"{"type":"result","status":"succeeded"}"#);
    cleaner.exit(ExitStatus::Code(0));
    assert!(on_both.searched.await);
    settle().await;
    let last = setup.launcher.specs.all().pop().expect("a worker");
    assert_eq!(setup.launcher.specs.len(), 4);
    assert_eq!(last.args, ["--fdash-job=job-1"]);
    started.handle.kill().await;
}

#[tokio::test(start_paused = true)]
async fn a_job_waits_for_every_cleanup_of_its_files() {
    let (setup, first) = cleaning().await;
    let left = [LeftFiles {
        job_id: setup.job.id.clone(),
        files: vec![test_path("/media/out/.fdash-partial-job-1-7")],
    }];
    let play = async {
        settle().await;
        let second = setup.launcher.processes.all().remove(1);
        let worker = setup.start();
        first.exit(ExitStatus::Code(0));
        settle().await;
        assert_eq!(setup.launcher.specs.len(), 2);
        second.exit(ExitStatus::Code(0));
        settle().await;
        assert_eq!(setup.launcher.specs.len(), 3);
        worker.started.handle.kill().await;
    };
    tokio::join!(setup.pool.remove_left_files(&left), play);
}

#[tokio::test(start_paused = true)]
async fn a_job_cancelled_while_it_waits_ends_without_a_worker() {
    let (setup, cleaner) = cleaning().await;
    let mut worker = setup.start();
    worker.started.handle.cancel("user");
    let events = worker.events().await;
    assert_eq!(events.len(), 2);
    assert_event!(
        events.first(),
        WorkerEvent::Result(WorkerResult::Cancelled { result: None })
    );
    assert_event!(
        events.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::Completed,
            status: ExitStatus::Unknown,
            ..
        }
    );
    cleaner.exit(ExitStatus::Code(0));
    settle().await;
    assert_eq!(setup.launcher.specs.len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_job_killed_while_it_waits_ends_once_and_without_a_worker() {
    let (setup, cleaner) = cleaning().await;
    let mut worker = setup.start();
    worker.started.handle.kill().await;
    worker.started.handle.cancel("user");
    cleaner.exit(ExitStatus::Code(0));
    let events = worker.events().await;
    assert_eq!(events.len(), 1);
    assert_event!(
        events.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::Crashed,
            status: ExitStatus::Unknown,
            ..
        }
    );
    assert_eq!(setup.launcher.specs.len(), 1);
}

/// R-B1: a walk stuck on a hung mount keeps sending heartbeats, and SIGKILL does not end a process
/// blocked in the kernel; the waiting job starts anyway once the time limit has passed.
#[tokio::test(start_paused = true)]
async fn a_cleanup_that_takes_too_long_is_given_up_and_the_waiting_job_starts() {
    let (setup, cleaner) = cleaning().await;
    cleaner.stuck.store(true, Ordering::SeqCst);
    let started = setup
        .pool
        .start(request(&setup.job))
        .expect("the job starts");
    for _ in 0..29 {
        cleaner.say(r#"{"type":"heartbeat","ts":0}"#);
        settle().await;
        advance(seconds(10)).await;
    }
    assert_eq!(setup.launcher.specs.len(), 1);
    cleaner.say(r#"{"type":"heartbeat","ts":0}"#);
    settle().await;
    advance(seconds(10)).await;
    assert_eq!(cleaner.signals.all(), [KillSignal::Kill]);
    setup.pool.cleanup_done().await;
    assert_eq!(setup.launcher.specs.len(), 2);
    let record = setup.logger.records.all().pop().expect("a record");
    assert!(record.message.contains("took too long"));
    assert_eq!(record.fields.get("timeLimitMs"), Some(&Json::from(300_000)));
    // A late exit of the stuck process changes nothing.
    cleaner.exit(ExitStatus::Signal("SIGKILL".to_owned()));
    settle().await;
    assert_eq!(setup.launcher.specs.len(), 2);
    started.handle.kill().await;
}

#[tokio::test(start_paused = true)]
async fn a_cleanup_worker_that_is_silent_or_breaks_the_protocol_is_killed() {
    let setup = Setup::new();
    let jobs = std::slice::from_ref(&setup.job);
    let cleanup = setup.pool.cleanup_orphans(jobs).await;
    settle().await;
    let cleaner = setup.launcher.processes.all().remove(0);
    advance(seconds(15)).await;
    assert_eq!(cleaner.signals.all(), [KillSignal::Kill]);
    assert!(!cleanup.searched.await);
    setup.pool.cleanup_done().await;

    for message in [r#"{"type":"unknown"}"#, r#"{"type":"nextRecordedSteps"}"#] {
        let (setup, cleaner) = cleaning().await;
        cleaner.say(message);
        settle().await;
        assert_eq!(cleaner.signals.all(), [KillSignal::Kill], "{message}");
        setup.pool.cleanup_done().await;
    }

    let (setup, cleaner) = cleaning().await;
    cleaner.break_link();
    settle().await;
    assert_eq!(cleaner.signals.all(), [KillSignal::Kill]);
    setup.pool.cleanup_done().await;
}
