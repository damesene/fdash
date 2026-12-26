//! What the worker tells its supervisor about steps; ended ones go in batches.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_contracts::{
    WorkerJobFolder, WorkerStep, WorkerToSupervisor, WorkerToSupervisorFoldersChanged,
    WorkerToSupervisorStepsDone, WorkerToSupervisorStepsIntended,
};
use fdash_core_api::wire::{intended_step_to_dto, job_folder_to_dto, step_to_dto};
use fdash_domain::{IntendedStep, JobFolder, JobStep};

use super::outbox::Outbox;
use super::replies::Replies;
use crate::executor::WhenCancelled;

/// Ended steps are sent in batches: when this many are waiting, or every flush interval.
const STEP_BATCH_SIZE: usize = 64;

/// What is not sent yet.
#[derive(Debug, Default)]
struct Ended {
    steps: Vec<WorkerStep>,
    folders: Vec<WorkerJobFolder>,
}

/// What the worker tells the supervisor about steps (brief 7.4): ended ones in batches, and the ones
/// about to begin, which wait until the supervisor has stored them.
#[derive(Debug)]
pub(super) struct StepReports {
    outbox: Arc<Outbox>,
    /// Held while they are sent, so that the batches leave in the order of the steps.
    ended: Mutex<Ended>,
    recorded: Replies<bool>,
}

impl StepReports {
    pub(super) fn new(outbox: Arc<Outbox>) -> Self {
        Self {
            outbox,
            ended: Mutex::default(),
            recorded: Replies::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Ended> {
        self.ended.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn ended(&self, step: &JobStep) {
        let mut ended = self.lock();
        ended.steps.push(step_to_dto(step));
        if ended.steps.len() >= STEP_BATCH_SIZE {
            self.send_ended(&mut ended);
        }
    }

    /// Goes before the ended steps.
    pub(super) fn folder_changed(&self, folder: &JobFolder) {
        let mut ended = self.lock();
        ended.folders.push(job_folder_to_dto(folder));
        if ended.folders.len() >= STEP_BATCH_SIZE {
            self.send_ended(&mut ended);
        }
    }

    pub(super) fn flush(&self) {
        self.send_ended(&mut self.lock());
    }

    /// The folders first: a job that goes on after a stop between the two does a step again that is not recorded, but
    /// never tells of a folder again.
    fn send_ended(&self, ended: &mut Ended) {
        let Ended { steps, folders } = std::mem::take(ended);
        if !folders.is_empty() {
            let message = WorkerToSupervisorFoldersChanged { folders };
            self.outbox
                .send(&WorkerToSupervisor::FoldersChanged(message));
        }
        if !steps.is_empty() {
            let message = WorkerToSupervisorStepsDone { steps };
            self.outbox.send(&WorkerToSupervisor::StepsDone(message));
        }
    }

    /// Returns whether the supervisor stored the steps, false once the job is cancelled, unless they are needed
    /// all the same (`when_cancelled`). Ended steps go first:
    /// the new ones may undo what a resumed job would look for (a name used again).
    pub(super) fn intended(&self, steps: &[IntendedStep], when_cancelled: WhenCancelled) -> bool {
        if steps.is_empty() {
            return true;
        }
        let send = |batch| {
            let mut ended = self.lock();
            self.send_ended(&mut ended);
            let steps = steps.iter().map(intended_step_to_dto).collect();
            let message = WorkerToSupervisorStepsIntended { batch, steps };
            self.outbox
                .send(&WorkerToSupervisor::StepsIntended(message));
        };
        let recorded = match when_cancelled {
            WhenCancelled::GiveUp => self.recorded.ask(send),
            WhenCancelled::WaitOn => self.recorded.ask_despite_cancel(send),
        };
        recorded.unwrap_or(false)
    }

    pub(super) fn recorded(&self, batch: u64, stored: bool) {
        self.recorded.answered(batch, stored);
    }

    /// The job is cancelled: only what it records on its way out is still waited for.
    pub(super) fn cancel(&self) {
        self.recorded.cancel();
    }

    /// The supervisor is gone: nobody waits any more.
    pub(super) fn close(&self) {
        self.recorded.close();
    }
}
