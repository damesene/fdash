//! Counterpart of `ThrottledProgress` in
//! `packages/job-runtime/src/plugin-task/plugin-task-runner.ts`.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use fdash_contracts::plugin_runtime::{ProgressPhase, ProgressUpdate};
use fdash_domain::{JobPhase, JobProgress};

use crate::executor::ExecutionReporter as _;
use crate::worker_runtime::JobContext;

/// Progress reaches the supervisor at most this often (brief 7.3: four per second).
const PROGRESS_INTERVAL_MS: i64 = 250;

/// `job.progress` at most every [`PROGRESS_INTERVAL_MS`]; the last update is never lost.
#[derive(Debug)]
pub(super) struct ThrottledProgress {
    context: Arc<JobContext>,
    state: Mutex<State>,
}

#[derive(Debug, Default)]
struct State {
    /// Not sent yet.
    latest: Option<JobProgress>,
    sent_at: Option<i64>,
    /// Somebody was asked to call [`ThrottledProgress::flush_later`].
    is_awaited: bool,
}

impl ThrottledProgress {
    pub(super) fn new(context: Arc<JobContext>) -> Self {
        let state = Mutex::default();
        Self { context, state }
    }

    /// Sends the update, or answers after how long it has to be sent with
    /// [`ThrottledProgress::flush_later`].
    pub(super) fn update(&self, update: &ProgressUpdate) -> Option<Duration> {
        let mut state = self.state();
        state.latest = Some(JobProgress {
            phase: match update.phase {
                Some(ProgressPhase::Scanning) => JobPhase::Scanning,
                Some(ProgressPhase::Working) | None => JobPhase::Working,
            },
            bytes_done: update.bytes_done.unwrap_or(0),
            bytes_total: update.bytes_total,
            items_done: update.items_done.unwrap_or(0),
            items_total: update.items_total,
            ..JobProgress::INITIAL
        });
        let since = |sent: i64| self.context.clock().elapsed().saturating_sub(sent);
        let wait = state
            .sent_at
            .map_or(0, |sent| PROGRESS_INTERVAL_MS.saturating_sub(since(sent)));
        match u64::try_from(wait) {
            Ok(wait) if wait > 0 => {
                let is_first = !std::mem::replace(&mut state.is_awaited, true);
                is_first.then(|| Duration::from_millis(wait))
            }
            _ => {
                self.send(&mut state);
                None
            }
        }
    }

    pub(super) fn flush(&self) {
        self.send(&mut self.state());
    }

    /// Sends what waited for its time.
    pub(super) fn flush_later(&self) {
        let mut state = self.state();
        state.is_awaited = false;
        self.send(&mut state);
    }

    fn send(&self, state: &mut State) {
        if let Some(latest) = state.latest.take() {
            self.context.progress(&latest);
            state.sent_at = Some(self.context.clock().elapsed());
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
