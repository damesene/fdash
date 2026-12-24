//! Counterpart of `packages/adapters-node/src/process/worker-stop.ts`.

use std::time::Duration;

use fdash_application::ports::{KillSignal, ManagedProcess};
use fdash_contracts::{SupervisorToWorker, SupervisorToWorkerCancel, Wire as _};
use tokio::time::{Instant, sleep_until};

use super::options::WorkerLimits;

/// How long a worker may take to end for a restart. Short, because the whole server waits for it:
/// enough to finish the current chunk and report the last steps.
pub(super) const RESTART_GRACE: Duration = Duration::from_secs(2);

/// How long a killed worker may take to be gone before the restart goes on without it. A process that
/// waits in the kernel, for a disk that does not answer, ends only when that wait does.
pub(super) const KILLED_GRACE: Duration = Duration::from_secs(3);

/// Stops one worker (brief 7.4): asks it first, then ends its process group when it does not react.
#[derive(Debug, Default)]
pub(super) struct WorkerStop {
    next: Option<(Instant, Escalation)>,
    asked: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Escalation {
    /// A cancelled worker did not end: SIGTERM.
    Term,
    Kill,
}

impl WorkerStop {
    /// The user cancelled: SIGTERM after the cancel grace period, SIGKILL after another. Asking again
    /// does not begin the periods anew.
    pub(super) fn cancel(
        &mut self,
        reason: &str,
        process: &dyn ManagedProcess,
        limits: &WorkerLimits,
    ) {
        send_cancel(process, reason);
        if !self.asked {
            self.asked = true;
            self.next = Some((Instant::now() + limits.cancel_grace, Escalation::Term));
        }
    }

    /// The server restarts: SIGKILL when the worker does not end soon, whatever ran before.
    pub(super) fn restart(&mut self, process: &dyn ManagedProcess) {
        send_cancel(process, "restart");
        self.asked = true;
        self.next = Some((Instant::now() + RESTART_GRACE, Escalation::Kill));
    }

    /// Waits until the worker has to be made to end, for ever while it need not.
    pub(super) async fn due(&self) -> Escalation {
        match self.next {
            Some((at, escalation)) => {
                sleep_until(at).await;
                escalation
            }
            None => std::future::pending().await,
        }
    }

    /// Does what became due.
    pub(super) fn escalate(
        &mut self,
        escalation: Escalation,
        process: &dyn ManagedProcess,
        limits: &WorkerLimits,
    ) {
        match escalation {
            Escalation::Term => {
                process.kill(KillSignal::Term);
                self.next = Some((Instant::now() + limits.kill_grace, Escalation::Kill));
            }
            Escalation::Kill => {
                process.kill(KillSignal::Kill);
                self.next = None;
            }
        }
    }
}

fn send_cancel(process: &dyn ManagedProcess, reason: &str) {
    let reason = reason.into();
    let message = SupervisorToWorker::Cancel(SupervisorToWorkerCancel { reason });
    process.send(message.to_json_text());
}
