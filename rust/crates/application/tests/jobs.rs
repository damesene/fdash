//! The job coordinator, the housekeeping and the controlled restart.

#![expect(clippy::unwrap_used, reason = "a test ends where its setup is wrong")]

mod jobs {
    pub(crate) mod coordinator;
    pub(crate) mod downloads;
    pub(crate) mod job_disks;
    pub(crate) mod log_lines;
    pub(crate) mod maintenance;
    pub(crate) mod questions;
    pub(crate) mod recovery;
    pub(crate) mod restart;
    pub(crate) mod restart_coordinator;
    pub(crate) mod support;
    pub(crate) mod unsaved;
}
