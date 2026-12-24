//! Counterpart of `packages/job-runtime/src/pending-questions.ts`.

use std::sync::Arc;

use fdash_application::{Answer, JobQuestion, Question};
use fdash_contracts::{WireText, WorkerToSupervisor, WorkerToSupervisorQuestion};
use fdash_core_api::wire::question_to_dto;

use super::outbox::Outbox;
use super::replies::Replies;

/// The questions a worker's job asks and waits for (a plan's conflicts, a plugin task's choices): each
/// gets an id, is sent, and waits until its answer arrives or the job is cancelled.
#[derive(Debug)]
pub(super) struct PendingQuestions {
    outbox: Arc<Outbox>,
    answers: Replies<Answer>,
}

impl PendingQuestions {
    pub(super) fn new(outbox: Arc<Outbox>) -> Self {
        let answers = Replies::default();
        Self { outbox, answers }
    }

    /// The answer, or `None` when the job is cancelled.
    pub(super) fn ask(&self, about: Question) -> Option<Answer> {
        self.answers.ask(|number| {
            let question_id = format!("q{number}");
            let question = question_to_dto(&JobQuestion { question_id, about });
            let message = WorkerToSupervisorQuestion { question };
            self.outbox.send(&WorkerToSupervisor::Question(message));
        })
    }

    pub(super) fn answered(&self, question_id: &WireText, answer: Answer) {
        let id = question_id.as_str().and_then(|id| id.strip_prefix('q'));
        if let Some(number) = id.and_then(|number| number.parse().ok()) {
            self.answers.answered(number, answer);
        }
    }

    /// The job was cancelled: every waiting question ends without an answer.
    pub(super) fn cancel_all(&self) {
        self.answers.close();
    }
}
