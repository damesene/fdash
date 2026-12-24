//! Counterpart of `packages/adapters-node/src/adapters.test.ts`, without the root registry.

#![expect(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "a test prepares files and ends where its setup is wrong"
)]

use std::io::{self, Write};
use std::sync::{Arc, Mutex};

use fdash_adapters::system::{
    AllowAllAccessPolicy, InProcessEventBus, JsonLogger, JsonLoggerOptions, LogThreshold,
    ProcessExitLifecycle, RESTART_EXIT_CODE, SingleUserIdentityProvider, SystemClock,
    TokioTaskSpawner, UuidV7IdGenerator, error_code,
};
use fdash_application::CoreEvent;
use fdash_application::ports::{
    AccessAction, AccessPolicy, AccessResource, ApplicationLifecycle, Clock, EventPublisher,
    IdGenerator, IdentityProvider, LogLevel, Logger, RequestMeta, TaskSpawner,
};
use fdash_application::testing::{FakeClock, Recording, RecordingLogger};
use fdash_domain::{DomainError, DomainErrorCode, UserId, UserIdentity};

fn run<T>(case: impl Future<Output = T>) -> T {
    let runtime = tokio::runtime::Builder::new_current_thread().build();
    runtime.unwrap().block_on(case)
}

fn levels(logger: &RecordingLogger) -> Vec<LogLevel> {
    let records = logger.records.all().into_iter();
    records.map(|record| record.level).collect()
}

#[test]
fn the_single_user_is_always_the_owner_who_may_do_everything() {
    let request = RequestMeta {
        headers: vec![("remote-user".to_owned(), "mallory".to_owned())],
        remote_address: None,
    };
    let identity = run(SingleUserIdentityProvider.identify(&request)).unwrap();
    assert_eq!(identity, UserIdentity::owner());
    let check = AllowAllAccessPolicy.check(&identity, AccessAction::Manage, AccessResource::System);
    assert_eq!(run(check), Ok(()));
}

#[test]
fn ids_are_unique_uuids_of_version_7_that_sort_by_time() {
    let ids: Vec<String> = (0..50).map(|_| UuidV7IdGenerator.next()).collect();
    for (at, id) in ids.iter().enumerate() {
        assert!(!ids[..at].contains(id));
        assert_eq!((id.len(), id.as_bytes()[14]), (36, b'7'), "{id}");
        assert!(b"89ab".contains(&id.as_bytes()[19]), "{id}");
        assert_eq!(*id, id.to_lowercase());
    }
    let first = SystemClock.now();
    while SystemClock.now() <= first + 1 {
        std::hint::spin_loop();
    }
    assert!(ids[49] < UuidV7IdGenerator.next());
}

#[test]
fn the_event_bus_isolates_a_failing_subscriber_and_lets_one_leave() {
    let logger = Arc::new(RecordingLogger::default());
    let bus = InProcessEventBus::new(logger.clone());
    let received = Recording::default();
    let failing = bus.subscribe(|_| panic!("bad subscriber"));
    let kept = received.clone();
    let subscription = bus.subscribe(move |event| kept.push(event.clone()));
    let event = CoreEvent::SettingsChanged {
        user_id: UserId::owner(),
        revision: 1,
    };
    bus.publish(event.clone());
    drop(subscription);
    bus.publish(event.clone());
    drop(failing);
    bus.publish(event.clone());
    assert_eq!(received.all(), [event]);
    assert_eq!(levels(&logger), [LogLevel::Error; 2]);
    let fields = logger.records.all()[0].fields.clone();
    assert_eq!(fields.get("eventType"), Some(&"settings.changed".into()));
    assert_eq!(fields.get("error"), Some(&"bad subscriber".into()));
}

#[test]
fn a_restart_shuts_down_and_ends_once_even_if_the_shutdown_fails() {
    let logger = Arc::new(RecordingLogger::default());
    let exits = Recording::default();
    let codes = exits.clone();
    let busy = || DomainError::new(DomainErrorCode::IoError, "db busy");
    let lifecycle = ProcessExitLifecycle::new(
        "s1".to_owned(),
        move || Box::pin(async move { Err(busy()) }),
        move |code| codes.push(code),
        logger.clone(),
    );
    run(lifecycle.restart());
    run(lifecycle.restart());
    assert_eq!(lifecycle.start_id(), "s1");
    assert_eq!((exits.all(), RESTART_EXIT_CODE), (vec![75], 75));
    assert_eq!(levels(&logger), [LogLevel::Info, LogLevel::Error]);
}

#[test]
fn a_background_task_that_panics_is_logged_and_ends_alone() {
    let logger = Arc::new(RecordingLogger::default());
    run(async {
        let runtime = tokio::runtime::Handle::current();
        let spawner = TokioTaskSpawner::new(runtime, logger.clone());
        spawner.spawn(Box::pin(async { panic!("lost") }));
        let (done, ended) = tokio::sync::oneshot::channel();
        spawner.spawn(Box::pin(async move { done.send(()).unwrap() }));
        ended.await.unwrap();
        while logger.records.is_empty() {
            tokio::task::yield_now().await;
        }
    });
    let records = logger.records.all();
    assert_eq!(records[0].fields.get("error"), Some(&"lost".into()));
}

/// Lines written so far.
#[derive(Clone, Default)]
struct Output(Arc<Mutex<Vec<u8>>>);

impl Write for Output {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[test]
fn the_log_has_the_lines_of_the_node_core() {
    let output = Output::default();
    let logger = JsonLogger::new(JsonLoggerOptions {
        level: LogThreshold::Info,
        name: "fdash".to_owned(),
        process_id: 7,
        host_name: Some("nas".to_owned()),
        clock: Arc::new(FakeClock::new(1_000)),
        output: Box::new(output.clone()),
    });
    let logger: &dyn Logger = &logger;
    logger.debug("Hidden", []);
    let job = logger.child([("jobId", "j1".into())].into_iter().collect());
    job.warn("Lost\n\"it\"", [("count", 2.into())]);
    let text = String::from_utf8(output.0.lock().unwrap().clone()).unwrap();
    let expected = r#"{"level":40,"time":1000,"pid":7,"hostname":"nas","name":"fdash","jobId":"j1","count":2,"msg":"Lost\n\"it\""}"#;
    assert_eq!(text, format!("{expected}\n"));
}

#[test]
fn system_errors_have_the_names_of_node() {
    let folder = tempfile::tempdir().unwrap();
    let missing = std::fs::read(folder.path().join("missing")).unwrap_err();
    assert_eq!(error_code(&missing), "ENOENT");
    let exists = std::fs::create_dir(folder.path()).unwrap_err();
    assert_eq!(error_code(&exists), "EEXIST");
    let full = tempfile::tempdir().unwrap();
    std::fs::write(full.path().join("a"), "").unwrap();
    let not_empty = std::fs::remove_dir(full.path()).unwrap_err();
    assert_eq!(error_code(&not_empty), "ENOTEMPTY");
    let slow = io::Error::from(io::ErrorKind::TimedOut);
    assert_eq!(error_code(&slow), "ETIMEDOUT");
}
