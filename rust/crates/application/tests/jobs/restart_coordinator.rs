//! The restart coordinator, with jobs and a lifecycle played by the test.

use std::fmt;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_application::ports::ApplicationLifecycle;
use fdash_application::testing::{
    FakeClock, Recording, RecordingEventPublisher, RecordingLogger, TestTasks,
};
use fdash_application::{
    CoreEvent, RestartControl, RestartCoordinator, RestartCoordinatorDeps, RestartJobs,
    RestartMode, RestartState, RestartView, RunningJobsListener,
};
use fdash_domain::DomainErrorCode;

use super::support::code;

#[derive(Default)]
struct FakeJobs {
    running: AtomicUsize,
    held: Recording<bool>,
    interrupted: AtomicUsize,
    listener: Mutex<Option<RunningJobsListener>>,
}

impl fmt::Debug for FakeJobs {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("FakeJobs")
    }
}

impl FakeJobs {
    /// Now this many jobs run.
    fn finish(&self, count: usize) {
        self.running.store(count, Ordering::SeqCst);
        let listener = self.listener.lock().unwrap().clone();
        listener.unwrap()(count);
    }
}

#[async_trait]
impl RestartJobs for FakeJobs {
    async fn hold_queued(&self, held: bool) {
        self.held.push(held);
    }

    async fn interrupt_running(&self) {
        self.interrupted.fetch_add(1, Ordering::SeqCst);
        self.finish(0);
    }

    fn running_jobs(&self) -> usize {
        self.running.load(Ordering::SeqCst)
    }

    fn on_running_jobs_changed(&self, listener: RunningJobsListener) {
        *self.listener.lock().unwrap() = Some(listener);
    }
}

#[derive(Debug, Default)]
struct FakeLifecycle {
    restarts: AtomicUsize,
}

#[async_trait]
impl ApplicationLifecycle for FakeLifecycle {
    fn start_id(&self) -> &'static str {
        "start-1"
    }

    async fn restart(&self) {
        self.restarts.fetch_add(1, Ordering::SeqCst);
    }
}

struct Test {
    jobs: Arc<FakeJobs>,
    lifecycle: Arc<FakeLifecycle>,
    events: Arc<RecordingEventPublisher>,
    tasks: TestTasks,
    coordinator: RestartCoordinator,
}

impl Test {
    fn new(running: usize) -> Self {
        let jobs = Arc::new(FakeJobs::default());
        jobs.running.store(running, Ordering::SeqCst);
        let lifecycle = Arc::new(FakeLifecycle::default());
        let events = Arc::new(RecordingEventPublisher::default());
        let tasks = TestTasks::default();
        let coordinator = RestartCoordinator::new(RestartCoordinatorDeps {
            jobs: jobs.clone(),
            lifecycle: lifecycle.clone(),
            events: events.clone(),
            clock: Arc::new(FakeClock::new(100)),
            logger: Arc::new(RecordingLogger::default()),
            tasks: Arc::new(tasks.clone()),
            pending_changes: Arc::new(|| true),
        });
        Self {
            jobs,
            lifecycle,
            events,
            tasks,
            coordinator,
        }
    }

    fn request(&self, mode: RestartMode) -> RestartView {
        self.tasks.run(self.coordinator.request(mode)).unwrap()
    }

    fn restarts(&self) -> usize {
        self.tasks.settle();
        self.lifecycle.restarts.load(Ordering::SeqCst)
    }

    fn published(&self) -> Vec<RestartView> {
        let events = self.events.events.all().into_iter();
        let views = events.filter_map(|event| match event {
            CoreEvent::Restart(view) => Some(view),
            _ => None,
        });
        views.collect()
    }
}

#[test]
fn reports_the_idle_state_with_the_pending_changes_running_jobs_and_start_id() {
    let expected = RestartView {
        state: RestartState::Idle,
        pending_changes: true,
        running_jobs: 2,
        start_id: "start-1".to_owned(),
    };
    assert_eq!(Test::new(2).coordinator.view(), expected);
}

#[test]
fn restarts_now_holds_queued_jobs_interrupts_running_ones_then_restarts() {
    let test = Test::new(2);
    let view = test.request(RestartMode::Now);
    let restarting = RestartState::Restarting {
        mode: RestartMode::Now,
        requested_at: 100,
    };
    assert_eq!(view.state, restarting);
    assert_eq!(test.restarts(), 1);
    assert_eq!(test.jobs.held.all(), [true]);
    assert_eq!(test.jobs.interrupted.load(Ordering::SeqCst), 1);
    assert!(test.published().iter().any(|view| view.state == restarting));
}

#[test]
fn waits_for_running_jobs_announces_their_count_and_restarts_at_zero() {
    let test = Test::new(2);
    let view = test.request(RestartMode::AfterJobs);
    assert_eq!(view.state, RestartState::Scheduled { requested_at: 100 });
    assert_eq!(test.jobs.held.all(), [true]);
    test.jobs.finish(1);
    assert_eq!(test.published().last().unwrap().running_jobs, 1);
    assert_eq!(test.restarts(), 0);
    test.jobs.finish(0);
    assert_eq!(test.restarts(), 1);
    assert_eq!(test.jobs.interrupted.load(Ordering::SeqCst), 0);
}

#[test]
fn cancels_a_scheduled_restart_and_releases_the_queued_jobs_but_not_one_in_progress() {
    let test = Test::new(1);
    test.request(RestartMode::AfterJobs);
    let cancelled = test.tasks.run(test.coordinator.cancel()).unwrap();
    assert_eq!(cancelled.state, RestartState::Idle);
    assert_eq!(test.jobs.held.all(), [true, false]);
    test.jobs.finish(0);
    assert_eq!(test.restarts(), 0);
    test.request(RestartMode::Now);
    let late = test.tasks.run(test.coordinator.cancel());
    assert_eq!(code(late), DomainErrorCode::Conflict);
    let twice = test.tasks.run(test.coordinator.request(RestartMode::Now));
    assert_eq!(code(twice), DomainErrorCode::Conflict);
}
