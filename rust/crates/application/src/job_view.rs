//! A job as clients see it: the stored record with its live progress and open question.

use fdash_domain::Job;

use crate::JobQuestion;

/// A job as clients see it: the stored record with live progress and the pending question.
#[derive(Debug, Clone, PartialEq)]
pub struct JobView {
    pub job: Job,
    pub question: Option<JobQuestion>,
    /// A queued job held because a restart is scheduled ("Waiting for application restart", brief
    /// 11.11): `holdReason: "restart"` on the wire.
    pub held_for_restart: bool,
}

impl From<Job> for JobView {
    fn from(job: Job) -> Self {
        Self {
            job,
            question: None,
            held_for_restart: false,
        }
    }
}
