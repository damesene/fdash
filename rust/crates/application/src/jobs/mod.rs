//! Counterpart of `packages/application/src/jobs`: the job coordinator and the housekeeping.

mod coordination;
mod download_bytes;
mod download_jobs;
mod job_coordinator;
mod job_drafts;
mod job_recovery;
mod job_rules;
mod job_saver;
mod job_stops;
mod maintenance;
mod plugin_steps;
mod prepared_retries;
mod recorded_steps;
mod running_job;
mod state;
mod upload_jobs;
mod waiting_lines;
mod worker_events;
mod worker_start;

pub use download_jobs::DOWNLOAD_CLAIM_MS;
pub use job_coordinator::{JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits};
pub use job_rules::FAST_LANE_MAX_OPERATIONS;
pub use maintenance::{Maintenance, MaintenanceReport, UPLOAD_IDLE_MS};
pub use recorded_steps::StoredSteps;
pub(crate) use recorded_steps::for_each_recorded_operation;
pub use upload_jobs::UPLOAD_PROGRESS_INTERVAL_MS;
