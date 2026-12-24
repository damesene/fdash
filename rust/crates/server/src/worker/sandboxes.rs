//! Counterpart of `sandboxes` in `apps/worker/src/main.ts`.

use std::sync::{Mutex, PoisonError};
use std::{mem, sync::Arc};

use fdash_application::ports::{
    KillSignal, ManagedProcess, ProcessLauncher, ProcessSpec, StartedProcess,
};
use fdash_domain::{DomainError, DomainErrorCode};

/// Starts the plugin sandboxes of a worker and ends them with it. A sandbox ends when its link does, but
/// one in an endless loop never hears of it, and nobody is left to kill it once the worker is gone.
#[derive(Debug)]
pub(super) struct Sandboxes {
    launcher: Arc<dyn ProcessLauncher>,
    state: Mutex<State>,
}

#[derive(Debug, Default)]
struct State {
    started: Vec<Arc<dyn ManagedProcess>>,
    ended: bool,
}

impl Sandboxes {
    pub(super) fn new(launcher: Arc<dyn ProcessLauncher>) -> Self {
        Self {
            launcher,
            state: Mutex::default(),
        }
    }

    /// Kills those that still run. None starts afterwards: the job may still be running.
    fn end(&self) {
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        state.ended = true;
        for sandbox in mem::take(&mut state.started) {
            // One that has ended is left alone.
            sandbox.kill(KillSignal::Kill);
        }
    }
}

impl ProcessLauncher for Sandboxes {
    fn spawn(&self, spec: &ProcessSpec) -> Result<StartedProcess, DomainError> {
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        if state.ended {
            let message = "The worker is ending";
            return Err(DomainError::new(DomainErrorCode::Cancelled, message));
        }
        let started = self.launcher.spawn(spec)?;
        state.started.push(Arc::clone(&started.process));
        Ok(started)
    }
}

/// Ends the sandboxes when it is dropped, however the worker ends.
#[derive(Debug)]
pub(super) struct EndWithWorker(pub(super) Arc<Sandboxes>);

impl Drop for EndWithWorker {
    fn drop(&mut self) {
        self.0.end();
    }
}
