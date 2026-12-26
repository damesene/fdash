//! The job database and the data of plugins, in SQLite.

mod copied_steps;
mod database;
mod draft_codec;
mod file_edit_codec;
mod job_codec;
mod job_list;
mod job_logs;
mod job_repository;
mod job_row;
mod label_codec;
mod left_files;
mod migrations;
mod plan_codec;
mod plugin_kv_store;
mod report_codec;
mod saved_steps;
mod step_intent_codec;
mod step_row;
mod undo_records;

pub use copied_steps::STEPS_PER_COPY;
pub(crate) use database::connect;
pub use database::{SqliteDatabase, SqliteError};
pub use job_logs::MAX_LOG_LINES_PER_JOB;
pub use job_repository::SqliteJobRepository;
pub use plugin_kv_store::SqlitePluginKvStore;
