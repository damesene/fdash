//! Counterpart of `packages/application/src/restart.ts` and of the interfaces of
//! `restart-coordinator.ts`.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, text_enum};

text_enum! {
    /// How the owner restarts the server so that installed, upgraded and removed plugins take effect
    /// (brief 8.4).
    RestartMode {
        /// Running jobs are cancelled in a controlled way and become interrupted (resumable).
        Now = "now",
        /// No new job starts; the restart happens when the running jobs have finished.
        AfterJobs = "afterJobs",
    }
}

/// Controlled restart of the application (brief 8.4).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum RestartState {
    #[default]
    Idle,
    /// Waiting for running jobs (always `AfterJobs`); queued jobs are held. Can be cancelled.
    Scheduled { requested_at: i64 },
    /// Shutting down; cannot be cancelled any more.
    Restarting {
        mode: RestartMode,
        requested_at: i64,
    },
}

impl RestartState {
    /// True when the job coordinator must not start queued jobs.
    pub fn holds_new_jobs(self) -> bool {
        self != Self::Idle
    }

    /// Requests a restart. `Now` goes straight to `Restarting`; `AfterJobs` schedules it, or restarts at
    /// once when nothing runs. Requesting `Now` while scheduled escalates. A second request while
    /// restarting fails with `CONFLICT`. `running_jobs`: see [`RestartState::with_running_jobs`].
    pub fn request(
        self,
        mode: RestartMode,
        now: i64,
        running_jobs: usize,
    ) -> Result<Self, DomainError> {
        match self {
            Self::Restarting { .. } => Err(conflict("A restart is already in progress")),
            _ if mode == RestartMode::Now || running_jobs == 0 => Ok(Self::Restarting {
                mode,
                requested_at: now,
            }),
            Self::Scheduled { .. } => Ok(self),
            Self::Idle => Ok(Self::Scheduled { requested_at: now }),
        }
    }

    /// Cancels a scheduled restart. Fails with `CONFLICT` once the restart is in progress.
    pub fn cancel(self) -> Result<Self, DomainError> {
        match self {
            Self::Idle | Self::Scheduled { .. } => Ok(Self::Idle),
            Self::Restarting { .. } => Err(conflict("The restart is already in progress")),
        }
    }

    /// The state once the number of running jobs changed: a scheduled restart starts at zero.
    /// "Running" means a worker process exists: status running, cancelling or waiting for input (a job
    /// waiting for an answer keeps a scheduled restart waiting until it is answered or cancelled).
    #[must_use]
    pub fn with_running_jobs(self, running_jobs: usize) -> Self {
        match self {
            Self::Scheduled { requested_at } if running_jobs == 0 => Self::Restarting {
                mode: RestartMode::AfterJobs,
                requested_at,
            },
            _ => self,
        }
    }
}

fn conflict(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::Conflict, message)
}

/// The restart state as clients see it (`GET /system/restart`, `system.restart`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestartView {
    pub state: RestartState,
    /// Plugin changes wait for the restart (brief 11.11).
    pub pending_changes: bool,
    pub running_jobs: usize,
    /// This start of the application; a client that sees another one reloads.
    pub start_id: String,
}

/// The controlled restart as the use cases see it; implemented by `RestartCoordinator`.
#[async_trait]
pub trait RestartControl: fmt::Debug + Send + Sync {
    fn view(&self) -> RestartView;

    /// Requests a restart; `CONFLICT` once one is in progress.
    async fn request(&self, mode: RestartMode) -> Result<RestartView, DomainError>;

    /// Cancels a scheduled restart: queued jobs start again. `CONFLICT` once it is in progress.
    async fn cancel(&self) -> Result<RestartView, DomainError>;
}

/// Called with the number of running jobs. It must not wait.
pub type RunningJobsListener = Arc<dyn Fn(usize) + Send + Sync>;

/// What a restart needs from the jobs (implemented by `JobCoordinator`): hold queued jobs, stop the
/// running ones as interrupted, and the number of running jobs as it changes.
#[async_trait]
pub trait RestartJobs: fmt::Debug + Send + Sync {
    /// While held, no queued job starts and none is accepted to run at once; queued jobs show the hold.
    async fn hold_queued(&self, held: bool);

    /// Stops every running job; each becomes interrupted (resumable after the restart, brief 8.4).
    async fn interrupt_running(&self);

    /// Jobs that run now: with a worker process (running, cancelling, waiting for input) or uploading.
    fn running_jobs(&self) -> usize;

    /// Called after every change of [`RestartJobs::running_jobs`].
    fn on_running_jobs_changed(&self, listener: RunningJobsListener);
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::{RestartMode, RestartState};

    const RESTARTING: RestartState = RestartState::Restarting {
        mode: RestartMode::Now,
        requested_at: 1,
    };

    fn after_jobs(requested_at: i64) -> RestartState {
        RestartState::Restarting {
            mode: RestartMode::AfterJobs,
            requested_at,
        }
    }

    #[test]
    fn restarts_at_once_when_asked_to_or_when_nothing_runs() {
        let now = RestartState::Idle.request(RestartMode::Now, 1, 3);
        assert_eq!(now, Ok(RESTARTING));
        let idle = RestartState::Idle.request(RestartMode::AfterJobs, 1, 0);
        assert_eq!(idle, Ok(after_jobs(1)));
    }

    #[test]
    fn waits_for_running_jobs_holds_new_ones_and_restarts_when_the_last_one_ends() {
        let scheduled = RestartState::Idle
            .request(RestartMode::AfterJobs, 5, 2)
            .unwrap();
        assert_eq!(scheduled, RestartState::Scheduled { requested_at: 5 });
        assert!(scheduled.holds_new_jobs());
        assert_eq!(scheduled.with_running_jobs(1), scheduled);
        assert_eq!(scheduled.with_running_jobs(0), after_jobs(5));
        let again = scheduled.request(RestartMode::AfterJobs, 6, 1);
        assert_eq!(again, Ok(scheduled));
        let escalated = scheduled.request(RestartMode::Now, 1, 1);
        assert_eq!(escalated, Ok(RESTARTING));
    }

    #[test]
    fn a_scheduled_restart_can_be_cancelled_but_not_one_in_progress() {
        let scheduled = RestartState::Scheduled { requested_at: 1 };
        assert_eq!(scheduled.cancel(), Ok(RestartState::Idle));
        assert!(!RestartState::Idle.holds_new_jobs());
        assert!(RESTARTING.cancel().is_err());
        assert!(RESTARTING.request(RestartMode::Now, 2, 0).is_err());
    }

    #[derive(Debug, Clone, Copy)]
    enum Step {
        Request(RestartMode, usize),
        Cancel,
        Jobs(usize),
    }

    fn steps() -> impl Strategy<Value = Vec<Step>> {
        let mode = prop::sample::select(RestartMode::ALL);
        let step = prop_oneof![
            (mode, 0..4_usize).prop_map(|(mode, running)| Step::Request(mode, running)),
            Just(Step::Cancel),
            (0..4_usize).prop_map(Step::Jobs),
        ];
        prop::collection::vec(step, 0..30)
    }

    proptest! {
        #[test]
        fn never_leaves_restarting(steps in steps()) {
            let mut state = RestartState::Idle;
            for step in steps {
                let next = match step {
                    Step::Request(mode, running) => state.request(mode, 1, running).unwrap_or(state),
                    Step::Cancel => state.cancel().unwrap_or(state),
                    Step::Jobs(running) => state.with_running_jobs(running),
                };
                let restarts = |state| matches!(state, RestartState::Restarting { .. });
                prop_assert!(!restarts(state) || restarts(next));
                state = next;
            }
        }
    }
}
