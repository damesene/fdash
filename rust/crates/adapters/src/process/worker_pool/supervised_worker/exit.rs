//! Counterpart of `packages/adapters-node/src/process/supervised-worker.ts`: what the end of a worker
//! means for its job.

use fdash_application::ports::{ExitStatus, WorkerEvent, WorkerExitReason};

use super::SupervisedWorker;

impl SupervisedWorker {
    /// The process has ended: removes what it left and reports its end.
    pub(super) async fn exited(self, status: ExitStatus) {
        let (roots, logger) = (&self.options.roots, &self.options.logger);
        let left_files = self.partials.remove_all(roots, logger).await;
        let ended = if self.has_result {
            WorkerExitReason::Completed
        } else {
            WorkerExitReason::Crashed
        };
        self.link.emit(WorkerEvent::Exited {
            reason: self
                .reason
                .filter(|reason| !ended_before_kill(*reason, &status))
                .unwrap_or(ended),
            status,
            left_files,
        });
    }
}

/// Whether a worker taken for unresponsive had ended by itself: what it left in its pipes is read
/// before its end is told, and the time for its next message can run out meanwhile.
fn ended_before_kill(reason: WorkerExitReason, status: &ExitStatus) -> bool {
    let killed = match status {
        ExitStatus::Signal(signal) => signal == "SIGKILL",
        ExitStatus::Code(_) => false,
        ExitStatus::Unknown => true,
    };
    reason == WorkerExitReason::Unresponsive && !killed
}
