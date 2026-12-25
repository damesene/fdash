//! Drives a controlled restart: waits for jobs or interrupts them, then ends the application (ADR-0012).

use std::convert::Infallible;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use fdash_domain::DomainError;
use futures_util::FutureExt as _;

use crate::ports::{ApplicationLifecycle, Clock, EventPublisher, Logger, TaskSpawner};
use crate::{CoreEvent, RestartControl, RestartJobs, RestartMode, RestartState, RestartView};

/// Whether plugin changes wait for a restart (the plugin manager knows).
pub type PendingChanges = Arc<dyn Fn() -> bool + Send + Sync>;

#[derive(Clone)]
pub struct RestartCoordinatorDeps {
    pub jobs: Arc<dyn RestartJobs>,
    pub lifecycle: Arc<dyn ApplicationLifecycle>,
    pub events: Arc<dyn EventPublisher>,
    pub clock: Arc<dyn Clock>,
    pub logger: Arc<dyn Logger>,
    pub tasks: Arc<dyn TaskSpawner>,
    pub pending_changes: PendingChanges,
}

impl fmt::Debug for RestartCoordinatorDeps {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("RestartCoordinatorDeps")
            .finish_non_exhaustive()
    }
}

/// Drives a controlled restart (brief 8.4, ADR-0012) with the state model [`RestartState`]: `Now`
/// interrupts the running jobs and restarts; `AfterJobs` holds queued jobs and restarts when the last
/// running job ends, until it is cancelled. Every change is announced. The restart itself runs in a
/// task of its own, so the client hears the answer first.
#[derive(Debug)]
pub struct RestartCoordinator(Arc<Restart>);

#[derive(Debug)]
struct Restart {
    deps: RestartCoordinatorDeps,
    state: Mutex<RestartState>,
    /// Held while the jobs are told, so that they hear the latest state last.
    telling: tokio::sync::Mutex<()>,
}

/// A change of the state that happened and still has to take effect.
struct Change {
    from: RestartState,
    to: RestartState,
}

impl RestartCoordinator {
    pub fn new(deps: RestartCoordinatorDeps) -> Self {
        let jobs = Arc::clone(&deps.jobs);
        let restart = Arc::new(Restart {
            deps,
            state: Mutex::default(),
            telling: tokio::sync::Mutex::default(),
        });
        // The jobs outlive nobody who listens to them.
        let listening = Arc::downgrade(&restart);
        jobs.on_running_jobs_changed(Arc::new(move |running_jobs| {
            if let Some(restart) = listening.upgrade() {
                restart.running_jobs_changed(running_jobs);
            }
        }));
        Self(restart)
    }

    /// Makes a change that goes on to its end, also when the caller stops waiting.
    async fn change(
        &self,
        next: impl FnOnce(RestartState) -> Result<RestartState, DomainError>,
    ) -> Result<RestartView, DomainError> {
        let change = self.0.change(next)?;
        self.0.log(&change);
        let restart = Arc::clone(&self.0);
        let (done, waiting) = tokio::sync::oneshot::channel();
        let effect = async move {
            restart.take_effect(change).await;
            // Nobody waits any more when the caller went away.
            drop(done.send(restart.view()));
        };
        self.0.deps.tasks.spawn(effect.boxed());
        // It is not sent when the task panicked, which is logged where tasks run.
        Ok(waiting.await.unwrap_or_else(|_| self.0.view()))
    }
}

#[async_trait]
impl RestartControl for RestartCoordinator {
    fn view(&self) -> RestartView {
        self.0.view()
    }

    async fn request(&self, mode: RestartMode) -> Result<RestartView, DomainError> {
        let now = self.0.deps.clock.now();
        let running_jobs = self.0.deps.jobs.running_jobs();
        let change = self.change(|state| state.request(mode, now, running_jobs));
        change.await
    }

    async fn cancel(&self) -> Result<RestartView, DomainError> {
        self.change(RestartState::cancel).await
    }
}

impl Restart {
    fn state(&self) -> MutexGuard<'_, RestartState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn view(&self) -> RestartView {
        RestartView {
            state: *self.state(),
            pending_changes: (self.deps.pending_changes)(),
            running_jobs: self.deps.jobs.running_jobs(),
            start_id: self.deps.lifecycle.start_id().to_owned(),
        }
    }

    fn change<E>(
        &self,
        next: impl FnOnce(RestartState) -> Result<RestartState, E>,
    ) -> Result<Change, E> {
        let mut state = self.state();
        let from = *state;
        let to = next(from)?;
        *state = to;
        Ok(Change { from, to })
    }

    fn log(&self, change: &Change) {
        let (mode, status) = match change.to {
            RestartState::Idle if change.from == RestartState::Idle => return,
            RestartState::Idle => {
                return self.deps.logger.info("Scheduled restart cancelled", []);
            }
            RestartState::Scheduled { .. } => (RestartMode::AfterJobs, "scheduled"),
            RestartState::Restarting { mode, .. } => (mode, "restarting"),
        };
        let fields = [("mode", mode.as_str().into()), ("status", status.into())];
        self.deps.logger.info("Restart requested", fields);
    }

    /// Called while a job ends, so what follows gets a task of its own.
    fn running_jobs_changed(self: &Arc<Self>, running_jobs: usize) {
        let next = |state: RestartState| Ok::<_, Infallible>(state.with_running_jobs(running_jobs));
        let Ok(change) = self.change(next);
        if change.from != change.to {
            let restart = Arc::clone(self);
            let effect = async move { restart.take_effect(change).await };
            self.deps.tasks.spawn(effect.boxed());
        } else if matches!(change.to, RestartState::Scheduled { .. }) {
            self.publish();
        }
    }

    async fn take_effect(self: &Arc<Self>, Change { from, to }: Change) {
        if to.holds_new_jobs() != from.holds_new_jobs() {
            let _telling = self.telling.lock().await;
            let held = self.state().holds_new_jobs();
            self.deps.jobs.hold_queued(held).await;
        }
        self.publish();
        if let RestartState::Restarting { mode, .. } = to {
            let restart = Arc::clone(self);
            let perform = async move { restart.perform(mode).await };
            self.deps.tasks.spawn(perform.boxed());
        }
    }

    async fn perform(&self, mode: RestartMode) {
        if mode == RestartMode::Now {
            self.deps.jobs.interrupt_running().await;
        }
        let fields = [("mode", mode.as_str().into())];
        self.deps.logger.info("Restarting the application", fields);
        self.deps.lifecycle.restart().await;
    }

    fn publish(&self) {
        self.deps.events.publish(CoreEvent::Restart(self.view()));
    }
}
